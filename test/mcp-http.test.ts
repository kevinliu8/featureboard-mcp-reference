import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TestHarness } from "wrangler";
import { accessToken, alice, postMcp, startFeatureboard } from "./featureboard";

let server: TestHarness;

beforeAll(async () => {
	server = (await startFeatureboard()).server;
});

afterAll(async () => {
	await server.close();
});

async function callMcp(body: unknown, token?: string) {
	return postMcp(server, body, token);
}

async function aliceAccessToken(): Promise<string> {
	return (await accessToken(server, alice, "mcp:read")).accessToken;
}

describe("POST /mcp", () => {
	it("rejects an unauthenticated call with resource metadata", async () => {
		const result = await callMcp({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
		});

		expect(result.status).toBe(401);
		expect(result.wwwAuthenticate).toContain("resource_metadata=");
		expect(result.wwwAuthenticate).toContain('scope="mcp:read"');
		expect(result.wwwAuthenticate).not.toContain("mcp:write");
		expect(result.wwwAuthenticate).toContain("http://localhost:8788");
	});

	it("challenges for write scope and succeeds after incremental authorization", async () => {
		const body = {
			jsonrpc: "2.0",
			id: 20,
			method: "tools/call",
			params: {
				name: "draft_status_update",
				arguments: {
					id: "acme-001",
					new_status: "in_progress",
					message: "Scope upgrade test",
				},
			},
		};
		const denied = await callMcp(body, await aliceAccessToken());
		expect(denied.status).toBe(403);
		expect(denied.wwwAuthenticate).toContain("insufficient_scope");
		expect(denied.wwwAuthenticate).toContain('scope="mcp:write"');
		const scopes = /scope="([^"]+)"/.exec(denied.wwwAuthenticate!)![1];
		const upgraded = await accessToken(server, alice, `mcp:read ${scopes}`);
		const accepted = await callMcp(body, upgraded.accessToken);
		expect(accepted.status).toBe(200);
		expect(accepted.json.result?.structuredContent?.draft).toBeDefined();
	});

	it("lists open Acme requests by ARR for Alice", async () => {
		const token = await aliceAccessToken();
		const result = await callMcp(
			{
				jsonrpc: "2.0",
				id: 2,
				method: "tools/call",
				params: {
					name: "list_feature_requests",
					arguments: { status: "open", sort: "arr_desc" },
				},
			},
			token,
		);

		expect(result.status, result.text).toBe(200);
		const requests = result.json.result!.structuredContent!.requests!;
		expect(requests.map((row: { id: string }) => row.id)).toEqual([
			"acme-001",
			"acme-002",
			"acme-003",
			"acme-004",
			"acme-006",
		]);
		expect(requests.every((row: { id: string }) => row.id.startsWith("acme-"))).toBe(true);
	});

	it("hides a Globex request from Alice", async () => {
		const token = await aliceAccessToken();
		const result = await callMcp(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: {
					name: "get_feature_request",
					arguments: { id: "globex-001" },
				},
			},
			token,
		);

		expect(result.status, result.text).toBe(200);
		expect(result.json.result!.structuredContent).toEqual({
			found: false,
			message: "not found",
		});
	});

	it("does not accept an org argument on either tool", async () => {
		const token = await aliceAccessToken();
		const result = await callMcp(
			{
				jsonrpc: "2.0",
				id: 4,
				method: "tools/list",
			},
			token,
		);

		expect(result.status, result.text).toBe(200);
		const tools = result.json.result!.tools as Array<{
			name: string;
			inputSchema: { properties?: Record<string, unknown> };
		}>;
		const listed = tools.filter((tool) =>
			["list_feature_requests", "get_feature_request"].includes(tool.name),
		);
		expect(listed.map((tool) => tool.name).sort()).toEqual([
			"get_feature_request",
			"list_feature_requests",
		]);
		for (const tool of listed) {
			expect(tool.inputSchema.properties ?? {}).not.toHaveProperty("org");
		}
	});

	it("rejects a feature id that is not org-prefix plus three digits", async () => {
		const token = await aliceAccessToken();
		const result = await callMcp(
			{
				jsonrpc: "2.0",
				id: 5,
				method: "tools/call",
				params: {
					name: "get_feature_request",
					arguments: { id: "../globex-001" },
				},
			},
			token,
		);

		expect(result.status, result.text).toBe(200);
		expect(result.json.result!.isError).toBe(true);
		expect(result.text).not.toContain("Warehouse API");
	});
});
