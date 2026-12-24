import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { expect, it, vi } from "vitest";
import { publicGitHubTicketSource } from "../examples/byo-api/github-source";
import { registerTicketTool } from "../examples/byo-api/register-ticket-tool";

const repo = "owner/project";
const origin = "https://api.github.com/repos/owner/project";
const record = { number: 12, title: "Public issue", state: "open", repository_url: origin };

it("calls only the host-configured public endpoint and handles malformed data safely", async () => {
	const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(record));
	const server = new McpServer({ name: "github", version: "1.0.0" });
	const client = new Client({ name: "github-test", version: "1.0.0" });
	registerTicketTool(server, publicGitHubTicketSource(repo, request));
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	try {
		await server.connect(serverSide);
		await client.connect(clientSide);
		const get = (id: string) => client.callTool({ name: "get_ticket", arguments: { id } });
		expect((await get("12")).structuredContent).toEqual({
			found: true,
			ticket: { id: "12", title: "Public issue", status: "open" },
		});
		expect(request).toHaveBeenCalledWith(
			origin + "/issues/12",
			expect.objectContaining({
				method: "GET",
				redirect: "error",
				signal: expect.any(AbortSignal),
				headers: {
					Accept: "application/vnd.github+json",
					"User-Agent": "featureboard-mcp-example",
				},
			}),
		);
		for (const id of ["../other", "0", "01", "https://example.com", "1234567890123456"]) {
			expect((await get(id)).structuredContent).toEqual({ found: false });
		}
		expect(
			(
				await client.callTool({
					name: "get_ticket",
					arguments: { id: "12", orgId: "other/project" },
				})
			).isError,
		).toBe(true);
		expect(request).toHaveBeenCalledTimes(1);
		request.mockResolvedValueOnce(
			Response.json({
				...record,
				repository_url: "https://api.github.com/repos/other/project",
			}),
		);
		expect((await get("12")).structuredContent).toEqual({ found: false });
		request.mockResolvedValueOnce(Response.json({ ...record, number: 13 }));
		expect((await get("12")).structuredContent).toEqual({ found: false });
		request.mockResolvedValueOnce(new Response(null, { status: 404 }));
		expect((await get("12")).structuredContent).toEqual({ found: false });
		for (const response of [
			new Response(null, { status: 429 }),
			new Response(null, { status: 500 }),
			Response.json({ ...record, title: 42 }),
		]) {
			request.mockResolvedValueOnce(response);
			const result = await get("12");
			expect(result.isError).toBe(true);
			expect(JSON.stringify(result.content)).toContain("Ticket service unavailable.");
		}
		request.mockRejectedValueOnce(new Error("private upstream response"));
		const failed = await get("12");
		expect(failed.isError).toBe(true);
		expect(JSON.stringify(failed.content)).not.toContain("private upstream response");
	} finally {
		await client.close();
		await server.close();
	}
});

it("validates the host configuration before making any requests", () => {
	for (const repo of ["a/..", "a/.", "a/b/c", "https://example.com", "a/b?x=y", "/b", "a/"]) {
		expect(() => publicGitHubTicketSource(repo)).toThrow("Expected a GitHub owner/repo.");
	}
});
