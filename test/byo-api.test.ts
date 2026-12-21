import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { registerTicketTool, type Reader } from "../examples/byo-api/register-ticket-tool";

it("discovers and calls the copied tool with each reader's own permissions", async () => {
	const server = new McpServer({ name: "support", version: "1.0.0" });
	const client = new Client({ name: "support-test", version: "1.0.0" });
	let reader: Reader | null = { userId: "alice", orgId: "acme" };
	const rows = [
		{ id: "T-1", orgId: "acme", owner: "alice", title: "Acme export", status: "open" },
		{ id: "T-1", orgId: "globex", owner: "gus", title: "Globex login", status: "closed" },
		{ id: "T-2", orgId: "globex", owner: "gus", title: "Plan change", status: "open" },
	];
	registerTicketTool(server, {
		requireReader() {
			if (!reader) throw new Error("no session");
			return reader;
		},
		async findTicket(actor, id) {
			if (id === "offline") throw new Error("upstream internal detail");
			return rows.find((r) => r.orgId === actor.orgId && r.owner === actor.userId && r.id === id) ?? null;
		},
	});
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	try {
		await server.connect(serverSide);
		await client.connect(clientSide);
		const { tools } = await client.listTools();
		expect(tools.map((t) => t.name)).toEqual(["get_ticket"]);
		const get = (id: string) => client.callTool({ name: "get_ticket", arguments: { id } });
		const acme = await get("T-1");
		const acmeTicket = { found: true, ticket: { id: "T-1", title: "Acme export", status: "open" } };
		expect(acme.structuredContent).toEqual(acmeTicket);
		expect(acme.content).toEqual([{ type: "text", text: JSON.stringify(acmeTicket) }]);
		expect((await get("T-2")).structuredContent).toEqual({ found: false });
		expect((await get("missing")).structuredContent).toEqual({ found: false });
		reader = { userId: "gus", orgId: "globex" };
		expect((await get("T-1")).structuredContent).toEqual({
			found: true, ticket: { id: "T-1", title: "Globex login", status: "closed" },
		});
		reader = { userId: "guest", orgId: "globex" };
		expect((await get("T-1")).structuredContent).toEqual({ found: false });
		const outage = await get("offline");
		expect(outage.isError).toBe(true);
		expect(JSON.stringify(outage.content)).not.toContain("upstream internal detail");
		reader = null;
		expect((await get("T-1")).isError).toBe(true);
	} finally {
		await client.close();
		await server.close();
	}
});

it("rejects mismatched adapter records and model-supplied organization IDs", async () => {
	const server = new McpServer({ name: "support", version: "1.0.0" });
	const client = new Client({ name: "support-test", version: "1.0.0" });
	let lookupCount = 0;
	registerTicketTool(server, {
		requireReader: () => ({ userId: "alice", orgId: "acme" }),
		async findTicket(_reader, id) {
			lookupCount++;
			// Synthetic faulty adapters: one ignores the org filter, the other the ID.
			return {
				orgId: id === "wrong-org" ? "globex" : "acme",
				id: id === "wrong-id" ? "different-ticket" : id,
				title: "Synthetic ticket",
				status: "open",
			};
		},
	});
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	try {
		await server.connect(serverSide);
		await client.connect(clientSide);
		const get = (id: string) => client.callTool({ name: "get_ticket", arguments: { id } });
		for (const id of ["wrong-org", "wrong-id"]) {
			const result = await get(id);
			expect(result.structuredContent).toEqual({ found: false });
			expect(result.content).toEqual([{ type: "text", text: JSON.stringify({ found: false }) }]);
		}
		expect(lookupCount).toBe(2);
		const rejected = await client.callTool({
			name: "get_ticket",
			arguments: { id: "T-1", orgId: "globex" },
		});
		expect(rejected.isError).toBe(true);
		expect(lookupCount).toBe(2);
		expect((await get("T-1")).structuredContent).toEqual({
			found: true,
			ticket: { id: "T-1", title: "Synthetic ticket", status: "open" },
		});
	} finally {
		await client.close();
		await server.close();
	}
});
