import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/hash";
import {
	accessToken,
	alice,
	gus,
	postMcp,
	refreshAccessToken,
	startFeatureboard,
	type FeatureboardHarness,
} from "./featureboard";

let harness: FeatureboardHarness;
let aliceWrite = "";
let aliceRead = "";
let gusWrite = "";

beforeAll(async () => {
	harness = await startFeatureboard();
	aliceWrite = (await accessToken(harness.server, alice, "mcp:read mcp:write")).accessToken;
	aliceRead = (await accessToken(harness.server, alice, "mcp:read")).accessToken;
	gusWrite = (await accessToken(harness.server, gus, "mcp:read mcp:write")).accessToken;
});

afterAll(async () => {
	await harness.server.close();
});

function credit(amount: number, reason: string, token?: string) {
	return {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: {
			name: "apply_account_credit",
			arguments: {
				amount_cents: amount,
				reason,
				...(token ? { confirmation_token: token } : {}),
			},
		},
	};
}

async function balance(orgId: string): Promise<number> {
	const row = await harness.db
		.prepare("SELECT credit_balance_cents AS balance FROM orgs WHERE id = ?")
		.bind(orgId)
		.first<{ balance: number }>();
	return row?.balance ?? -1;
}

async function status(orgId: string, id: string): Promise<string | undefined> {
	const row = await harness.db
		.prepare("SELECT status FROM feature_requests WHERE org_id = ? AND id = ?")
		.bind(orgId, id)
		.first<{ status: string }>();
	return row?.status;
}

describe("writes", () => {
	it("advertises mcp:write on the resource metadata", async () => {
		const response = await harness.server
			.getWorker("featureboard-mcp")
			.fetch("http://localhost:8788/.well-known/oauth-protected-resource/mcp");
		const metadata = (await response.json()) as { scopes_supported: string[] };
		expect(metadata.scopes_supported).toContain("mcp:write");
		const discovery = (await (
			await harness.server
				.getWorker("featureboard-auth")
				.fetch("http://localhost:8789/.well-known/oauth-authorization-server")
		).json()) as { scopes_supported: string[] };
		expect(discovery.scopes_supported).toContain("mcp:write");
	});

	it("refuses a read-only token before it can change the balance", async () => {
		const before = await balance("acme");
		const result = await postMcp(harness.server, credit(100, "read only"), aliceRead);
		expect(result.status).toBe(403);
		expect(result.wwwAuthenticate).toContain("insufficient_scope");
		expect(result.json.error).toBe("insufficient_scope");
		expect(await balance("acme")).toBe(before);
	});

	it("returns a token without changing the balance, then commits the same credit", async () => {
		const before = await balance("acme");
		const preview = await postMcp(harness.server, credit(250, "goodwill"), aliceWrite);
		expect(preview.status, preview.text).toBe(200);
		const body = preview.json.result?.structuredContent;
		expect(body?.committed).toBe(false);
		expect(body?.confirmation_token).toEqual(expect.any(String));
		expect(body?.balance_before_cents).toBe(before);
		expect(body?.balance_after_cents).toBe(before + 250);
		expect(await balance("acme")).toBe(before);

		const committed = await postMcp(
			harness.server,
			credit(250, "goodwill", String(body?.confirmation_token)),
			aliceWrite,
		);
		expect(committed.status, committed.text).toBe(200);
		expect(committed.json.result?.structuredContent?.committed).toBe(true);
		expect(await balance("acme")).toBe(before + 250);

		const raw = await harness.db
			.prepare("SELECT COUNT(*) AS count FROM confirmation_tokens WHERE token_hash = ?")
			.bind(String(body?.confirmation_token))
			.first<{ count: number }>();
		expect(raw?.count).toBe(0);
		const hashed = await harness.db
			.prepare("SELECT COUNT(*) AS count FROM confirmation_tokens WHERE token_hash = ?")
			.bind(await sha256Hex(String(body?.confirmation_token)))
			.first<{ count: number }>();
		expect(hashed?.count).toBe(1);
	});

	it("commits a shared token once when both confirms use the same clock", async () => {
		const now = "2026-02-01T00:00:00.000Z";
		const before = await balance("acme");
		const preview = await postMcp(
			harness.server,
			credit(700, "same clock"),
			aliceWrite,
			now,
		);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const first = await postMcp(
			harness.server,
			credit(700, "same clock", token),
			aliceWrite,
			now,
		);
		const second = await postMcp(
			harness.server,
			credit(700, "same clock", token),
			aliceWrite,
			now,
		);
		const outcomes = [first, second].map((result) => result.json.result?.structuredContent);
		expect(outcomes.filter((outcome) => outcome?.committed === true)).toHaveLength(1);
		expect(outcomes.filter((outcome) => outcome?.refused === true)).toHaveLength(1);
		expect(await balance("acme")).toBe(before + 700);
	});

	it.each([
		["zero", 0],
		["negative", -50],
		["non-integer", 10.5],
		["over the cap", 100_001],
		["a string", "1000"],
	])("rejects an amount that is %s", async (_label, amount) => {
		const before = await balance("acme");
		const result = await postMcp(
			harness.server,
			{
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: {
					name: "apply_account_credit",
					arguments: { amount_cents: amount, reason: "invalid amount" },
				},
			},
			aliceWrite,
		);
		const content = result.json.result?.structuredContent;
		expect(result.json.result?.isError === true || content?.refused === true, result.text).toBe(
			true,
		);
		expect(content?.committed).not.toBe(true);
		expect(await balance("acme")).toBe(before);
	});

	it("refuses a token when the reason changes", async () => {
		const before = await balance("acme");
		const preview = await postMcp(harness.server, credit(800, "original reason"), aliceWrite);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const refused = await postMcp(
			harness.server,
			credit(800, "changed reason", token),
			aliceWrite,
		);
		expect(refused.json.result?.structuredContent?.refused).toBe(true);
		expect(await balance("acme")).toBe(before);
	});

	it("lets one of several parallel confirms commit", async () => {
		const now = "2026-03-01T00:00:00.000Z";
		const before = await balance("acme");
		const preview = await postMcp(
			harness.server,
			credit(900, "parallel"),
			aliceWrite,
			now,
		);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const results = await Promise.all(
			Array.from({ length: 6 }, () =>
				postMcp(harness.server, credit(900, "parallel", token), aliceWrite, now),
			),
		);
		const committed = results.filter(
			(result) => result.json.result?.structuredContent?.committed === true,
		);
		const refused = results.filter(
			(result) => result.json.result?.structuredContent?.refused === true,
		);
		expect(committed).toHaveLength(1);
		expect(refused).toHaveLength(5);
		expect(await balance("acme")).toBe(before + 900);
	});

	it("does not render a script-tag credit reason on the audit page", async () => {
		const reason = "<script>alert(1)</script>";
		const preview = await postMcp(harness.server, credit(13579, reason), aliceWrite);
		expect(preview.json.result?.structuredContent?.committed).toBe(false);
		const page = await harness.server.getWorker("featureboard-mcp").fetch("http://localhost:8788/audit", {
			headers: { authorization: `Bearer ${aliceWrite}` },
		});
		const html = await page.text();
		expect(html).not.toContain(reason);
		expect(html).not.toContain("<script");
		expect(html).toContain(">13579<");
	});

	it("refuses an expired token without changing the balance", async () => {
		const before = await balance("acme");
		const preview = await postMcp(
			harness.server,
			credit(300, "expire me"),
			aliceWrite,
			"2026-01-01T00:00:00.000Z",
		);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const refused = await postMcp(
			harness.server,
			credit(300, "expire me", token),
			aliceWrite,
			"2026-01-01T00:06:00.000Z",
		);
		expect(refused.json.result?.structuredContent?.refused).toBe(true);
		expect(await balance("acme")).toBe(before);
	});

	it("refuses a reused token without a second balance change", async () => {
		const before = await balance("acme");
		const preview = await postMcp(harness.server, credit(400, "once"), aliceWrite);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const first = await postMcp(harness.server, credit(400, "once", token), aliceWrite);
		expect(first.json.result?.structuredContent?.committed).toBe(true);
		const second = await postMcp(harness.server, credit(400, "once", token), aliceWrite);
		expect(second.json.result?.structuredContent?.refused).toBe(true);
		expect(await balance("acme")).toBe(before + 400);
	});

	it("refuses Gus's token when Alice presents it", async () => {
		const acmeBefore = await balance("acme");
		const globexBefore = await balance("globex");
		const preview = await postMcp(harness.server, credit(500, "gus only"), gusWrite);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const refused = await postMcp(
			harness.server,
			credit(500, "gus only", token),
			aliceWrite,
		);
		expect(refused.json.result?.structuredContent?.refused).toBe(true);
		expect(await balance("acme")).toBe(acmeBefore);
		expect(await balance("globex")).toBe(globexBefore);
	});

	it("refuses a token when the amount changes", async () => {
		const before = await balance("acme");
		const preview = await postMcp(harness.server, credit(600, "same reason"), aliceWrite);
		const token = String(preview.json.result?.structuredContent?.confirmation_token);
		const refused = await postMcp(
			harness.server,
			credit(601, "same reason", token),
			aliceWrite,
		);
		expect(refused.json.result?.structuredContent?.refused).toBe(true);
		expect(await balance("acme")).toBe(before);
	});

	it("stores a draft without changing the live status and hides the other org", async () => {
		expect(await status("acme", "acme-001")).toBe("open");
		const drafted = await postMcp(
			harness.server,
			{
				jsonrpc: "2.0",
				id: 2,
				method: "tools/call",
				params: {
					name: "draft_status_update",
					arguments: { id: "acme-001", new_status: "closed", message: "later" },
				},
			},
			aliceWrite,
		);
		expect(drafted.status, drafted.text).toBe(200);
		expect(drafted.json.result?.structuredContent?.draft).toMatchObject({
			requestId: "acme-001",
			newStatus: "closed",
			userId: "u_alice",
			orgId: "acme",
		});
		expect(await status("acme", "acme-001")).toBe("open");

		const hidden = await postMcp(
			harness.server,
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: {
					name: "draft_status_update",
					arguments: { id: "globex-001", new_status: "closed", message: "nope" },
				},
			},
			aliceWrite,
		);
		expect(hidden.json.result?.structuredContent).toEqual({
			found: false,
			message: "not found",
		});
		expect(await status("globex", "globex-001")).toBe("open");
	});

	it("shows Alice only her own audit rows, including refusals", async () => {
		const aliceCredit = await postMcp(harness.server, credit(2500, "SLA miss"), aliceWrite);
		const token = String(aliceCredit.json.result?.structuredContent?.confirmation_token);
		await postMcp(harness.server, credit(2500, "SLA miss", token), aliceWrite);
		await postMcp(harness.server, credit(2500, "SLA miss", token), aliceWrite);
		await postMcp(harness.server, credit(2600, "Gus audit preview"), gusWrite);

		const alicePage = await harness.server.getWorker("featureboard-mcp").fetch("http://localhost:8788/audit", {
			headers: { authorization: `Bearer ${aliceWrite}` },
		});
		expect(alicePage.status).toBe(200);
		const aliceHtml = await alicePage.text();
		expect(aliceHtml).toContain("Signed in as alice@acme.test");
		expect(aliceHtml).toContain("Time (UTC)");
		expect(aliceHtml).toMatch(
			/<time datetime="(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})\.\d{3}Z">\1 \2<\/time>/,
		);
		const outcomes = [...aliceHtml.matchAll(/<td>([^<]+)<\/td>\n<td>2500<\/td>/g)].map(
			(row) => row[1],
		);
		expect(outcomes).toEqual(["previewed", "committed", "refused"]);
		expect(aliceHtml).not.toContain("gus@globex.test");
		expect(aliceHtml).not.toContain("<td>2600</td>");

		const gusPage = await harness.server.getWorker("featureboard-mcp").fetch("http://localhost:8788/audit", {
			headers: { authorization: `Bearer ${gusWrite}` },
		});
		const gusHtml = await gusPage.text();
		expect(gusHtml).toContain("Signed in as gus@globex.test");
		expect(gusHtml).toContain("<td>2600</td>");
		expect(gusHtml).not.toContain("<td>2500</td>");
	});

	it("lists only Globex rows for Gus", async () => {
		const listed = await postMcp(
			harness.server,
			{
				jsonrpc: "2.0",
				id: 4,
				method: "tools/call",
				params: {
					name: "list_feature_requests",
					arguments: { status: "open", sort: "arr_desc" },
				},
			},
			gusWrite,
		);
		const ids = listed.json.result?.structuredContent?.requests?.map((row) => row.id) ?? [];
		expect(ids[0]).toBe("globex-001");
		expect(ids.some((id) => id.startsWith("acme-"))).toBe(false);
		const hidden = await postMcp(
			harness.server,
			{
				jsonrpc: "2.0",
				id: 5,
				method: "tools/call",
				params: { name: "get_feature_request", arguments: { id: "acme-001" } },
			},
			gusWrite,
		);
		expect(hidden.json.result?.structuredContent).toEqual({ found: false, message: "not found" });
	});

	it("accepts a refresh token", async () => {
		const issued = await accessToken(harness.server, alice, "mcp:read offline_access");
		expect(issued.refreshToken).toEqual(expect.any(String));
		const refreshed = await refreshAccessToken(
			harness.server,
			issued.clientId,
			issued.refreshToken!,
		);
		const listed = await postMcp(
			harness.server,
			{ jsonrpc: "2.0", id: 6, method: "tools/list" },
			refreshed,
		);
		expect(listed.status, listed.text).toBe(200);
		expect(listed.json.result?.tools?.map((tool) => tool.name)).toContain("apply_account_credit");
	});

	it("returns invalid_client when a CIMD document cannot be fetched", async () => {
		const response = await harness.server.getWorker("featureboard-auth").fetch(
			"http://localhost:8789/authorize?response_type=code&client_id=https%3A%2F%2F127.0.0.1%2Foauth%2Fclient.json&redirect_uri=http%3A%2F%2F127.0.0.1%3A6274%2Foauth%2Fcallback",
		);
		expect(response.status).toBe(400);
		const body = (await response.json()) as { error?: string };
		expect(body.error).toBe("invalid_client");
		expect(JSON.stringify(body)).not.toContain("CIMD fetch failed");
	});
});
