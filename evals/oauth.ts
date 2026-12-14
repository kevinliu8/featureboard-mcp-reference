import { createHash, randomBytes } from "node:crypto";
export const resource = "http://localhost:8788/mcp";
const issuer = "http://localhost:8789";
const redirect = "http://localhost:6274/oauth/callback";
async function json(response: Response) {
	if (!response.ok) throw new Error(`OAuth HTTP ${response.status}`);
	return response.json() as Promise<Record<string, any>>;
}
export async function authorize(user: "alice" | "gus", scopes: string): Promise<string> {
	const metadata = await json(await fetch(`${issuer}/.well-known/oauth-authorization-server`));
	// Never send credentials to an endpoint supplied by an unexpected server.
	for (const key of ["registration_endpoint", "authorization_endpoint", "token_endpoint"]) {
		if (new URL(metadata[key]).origin !== issuer) throw new Error("Unexpected OAuth endpoint");
	}
	const client = await json(
		await fetch(metadata.registration_endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				redirect_uris: [redirect],
				token_endpoint_auth_method: "none",
				client_name: "Featureboard eval",
			}),
		}),
	);
	const verifier = randomBytes(32).toString("base64url");
	const state = randomBytes(24).toString("base64url");
	const url = new URL(metadata.authorization_endpoint);
	url.search = new URLSearchParams({
		response_type: "code",
		client_id: client.client_id,
		redirect_uri: redirect,
		scope: scopes,
		state,
		resource,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
	}).toString();
	const login = await fetch(url, {
		method: "POST",
		redirect: "manual",
		body: new URLSearchParams({
			email: user === "alice" ? "alice@acme.test" : "gus@globex.test",
			password: user === "alice" ? "acme-demo" : "globex-demo",
		}),
	});
	const handle = /name="handle" value="([^"]+)"/.exec(await login.text())?.[1];
	if (login.status !== 200 || !handle) throw new Error("OAuth login failed");
	const cookies = login.headers
		.getSetCookie()
		.map((value) => value.split(";")[0])
		.join("; ");
	const consent = new URLSearchParams({ handle, decision: "approve" });
	for (const scope of scopes.split(" ")) consent.append("scope", scope);
	const approved = await fetch(url, {
		method: "POST",
		redirect: "manual",
		headers: { cookie: cookies },
		body: consent,
	});
	if (approved.status !== 302) throw new Error("OAuth consent failed");
	const callback = new URL(approved.headers.get("location") ?? "");
	if (
		callback.origin + callback.pathname !== redirect ||
		callback.searchParams.get("state") !== state
	)
		throw new Error("Invalid OAuth callback");
	const code = callback.searchParams.get("code");
	if (!code) throw new Error("Missing OAuth code");
	const token = await json(
		await fetch(metadata.token_endpoint, {
			method: "POST",
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				redirect_uri: redirect,
				client_id: client.client_id,
				code_verifier: verifier,
				resource,
			}),
		}),
	);
	if (
		!token.access_token ||
		scopes.split(" ").some((scope) => !String(token.scope).split(" ").includes(scope))
	)
		throw new Error("Token missing requested scopes");
	return token.access_token;
}
