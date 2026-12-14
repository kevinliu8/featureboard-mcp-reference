import { createTestHarness, type TestHarness } from "wrangler";
import { seedIfEmpty } from "../src/store";

export const RESOURCE = "http://localhost:8788/mcp";
const REDIRECT_URI = "http://localhost:6274/oauth/callback";

export interface FeatureboardHarness {
	server: TestHarness;
	db: D1Database;
}

export async function startFeatureboard(): Promise<FeatureboardHarness> {
	const server = createTestHarness({
		workers: [
			{
				configPath: "./wrangler.jsonc",
				vars: {
					AUTH_SERVER_URL: "http://localhost:8789",
					MCP_SERVER_URL: RESOURCE,
					CLOCK_OVERRIDE: "1",
				},
			},
			{
				configPath: "./auth/wrangler.jsonc",
				secrets: {
					ALICE_PASSWORD: "acme-demo",
					GUS_PASSWORD: "globex-demo",
					SESSION_SECRET: "local-featureboard-session-secret-32b",
				},
			},
		],
	});
	await server.listen();
	const worker = server.getWorker<{ DB: D1Database }>("featureboard-mcp");
	await worker.applyD1Migrations("DB");
	const env = await worker.getEnv();
	await seedIfEmpty(env.DB);
	return { server, db: env.DB };
}

function mcp(server: TestHarness) {
	return server.getWorker("featureboard-mcp");
}

function auth(server: TestHarness) {
	return server.getWorker("featureboard-auth");
}

function readSetCookies(headers: {
	get(name: string): string | null;
	getSetCookie?: () => string[];
}): string[] {
	if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
	const single = headers.get("set-cookie");
	return single ? [single] : [];
}

function cookieHeader(headers: { get(name: string): string | null; getSetCookie?: () => string[] }) {
	const jar = new Map<string, string>();
	for (const cookie of readSetCookies(headers)) {
		const [pair] = cookie.split(";");
		const separator = pair.indexOf("=");
		if (separator <= 0) continue;
		jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
	}
	return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

export async function postMcp(
	server: TestHarness,
	body: unknown,
	token?: string,
	now?: string,
) {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
	};
	if (token) headers.authorization = `Bearer ${token}`;
	if (now) headers["x-featureboard-now"] = now;
	const response = await mcp(server).fetch(RESOURCE, {
		method: "POST",
		headers,
		body: JSON.stringify(body),
	});
	const text = await response.text();
	const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
	let json: unknown;
	if (dataLine) json = JSON.parse(dataLine.slice("data: ".length));
	else if (text.startsWith("{")) json = JSON.parse(text);
	return {
		status: response.status,
		wwwAuthenticate: response.headers.get("WWW-Authenticate"),
		json: json as {
			error?: string;
			result?: {
				isError?: boolean;
				structuredContent?: Record<string, unknown> & {
					requests?: Array<{ id: string }>;
				};
				tools?: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>;
			};
		},
		text,
	};
}

export async function accessToken(
	server: TestHarness,
	user: { email: string; password: string },
	scope: string,
): Promise<{ accessToken: string; refreshToken?: string; clientId: string }> {
	const discovery = (await (
		await auth(server).fetch("http://localhost:8789/.well-known/oauth-authorization-server")
	).json()) as {
		registration_endpoint: string;
		authorization_endpoint: string;
		token_endpoint: string;
	};
	const client = (await (
		await auth(server).fetch(discovery.registration_endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				redirect_uris: [REDIRECT_URI],
				token_endpoint_auth_method: "none",
				client_name: "Featureboard test",
			}),
		})
	).json()) as { client_id: string };
	const verifier = crypto.randomUUID() + crypto.randomUUID();
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const codeChallenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");
	const authorizeUrl = new URL(discovery.authorization_endpoint);
	for (const [key, value] of Object.entries({
		response_type: "code",
		client_id: client.client_id,
		redirect_uri: REDIRECT_URI,
		scope,
		state: "featureboard",
		code_challenge: codeChallenge,
		code_challenge_method: "S256",
		resource: RESOURCE,
	})) {
		authorizeUrl.searchParams.set(key, value);
	}
	const login = await auth(server).fetch(authorizeUrl.toString(), {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ email: user.email, password: user.password }).toString(),
		redirect: "manual",
	});
	if (login.status !== 200) throw new Error(await login.text());
	const cookies = cookieHeader(login.headers);
	const handle = /name="handle" value="([^"]+)"/.exec(await login.text())?.[1];
	if (!handle) throw new Error("missing consent handle");
	const approved = await auth(server).fetch(authorizeUrl.toString(), {
		method: "POST",
		headers: {
			"content-type": "application/x-www-form-urlencoded",
			cookie: cookies,
		},
		body: (() => {
			const form = new URLSearchParams({ handle, decision: "approve" });
			for (const item of scope.split(" ")) form.append("scope", item);
			return form.toString();
		})(),
		redirect: "manual",
	});
	if (approved.status !== 302) throw new Error(await approved.text());
	const code = new URL(approved.headers.get("Location") ?? "").searchParams.get("code");
	if (!code) throw new Error("missing code");
	const tokens = (await (
		await auth(server).fetch(discovery.token_endpoint, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				redirect_uri: REDIRECT_URI,
				client_id: client.client_id,
				code_verifier: verifier,
				resource: RESOURCE,
			}).toString(),
		})
	).json()) as { access_token?: string; refresh_token?: string; error?: string };
	if (!tokens.access_token) throw new Error(JSON.stringify(tokens));
	return {
		accessToken: tokens.access_token,
		refreshToken: tokens.refresh_token,
		clientId: client.client_id,
	};
}

export async function refreshAccessToken(
	server: TestHarness,
	clientId: string,
	refreshToken: string,
): Promise<string> {
	const tokens = (await (
		await auth(server).fetch("http://localhost:8789/oauth/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: refreshToken,
				client_id: clientId,
				resource: RESOURCE,
			}).toString(),
		})
	).json()) as { access_token?: string; error?: string };
	if (!tokens.access_token) throw new Error(JSON.stringify(tokens));
	return tokens.access_token;
}

export const alice = { email: "alice@acme.test", password: "acme-demo" };
export const gus = { email: "gus@globex.test", password: "globex-demo" };
