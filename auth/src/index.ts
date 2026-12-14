import {
	AuthorizationError,
	CimdFetchError,
	OAuthAuthorizationServer,
	type AuthRequest,
	type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { env, WorkerEntrypoint } from "cloudflare:workers";
import type { AuthProps } from "../../src/auth-props";
import { findDemoUser, type DemoUser } from "../../src/demo-users";
import { emailFromSessionCookie, sessionCookie } from "./session";

interface AuthEnv {
	OAUTH_KV: KVNamespace;
	ISSUER: string;
	MCP_SERVER_URL: string;
	ALICE_PASSWORD: string;
	GUS_PASSWORD: string;
	SESSION_SECRET: string;
}

const SCOPES = ["mcp:read", "mcp:write", "offline_access"];
const settings = env as unknown as AuthEnv;

const authorizationServer = new OAuthAuthorizationServer<AuthEnv>({
	issuer: settings.ISSUER,
	resources: [settings.MCP_SERVER_URL],
	scopesSupported: SCOPES,
	clientIdMetadataDocumentEnabled: true,
	clientRegistrationEndpoint: "/oauth/register",
});

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function page(title: string, body: string): Response {
	return new Response(
		`<!doctype html>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<main>
${body}
</main>`,
		{ headers: { "content-type": "text/html; charset=utf-8" } },
	);
}

function loginPage(request: Request, message?: string): Response {
	const notice = message ? `<p>${escapeHtml(message)}</p>` : "";
	return page(
		"Sign in to Featureboard",
		`${notice}
<form method="post" action="${escapeHtml(request.url)}">
  <label>Email <input name="email" type="email" autocomplete="username" required></label>
  <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
  <button type="submit">Sign in</button>
</form>
<p>Demo users: alice@acme.test and gus@globex.test.</p>`,
	);
}

async function digest(value: string): Promise<Uint8Array> {
	return new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
	);
}

async function passwordsMatch(input: string, expected: string): Promise<boolean> {
	const left = await digest(input);
	const right = await digest(expected);
	let diff = 0;
	for (let index = 0; index < left.length; index += 1) {
		diff |= left[index] ^ right[index];
	}
	return diff === 0;
}

async function authenticate(
	authEnv: AuthEnv,
	form: FormData,
): Promise<DemoUser | undefined> {
	const email = String(form.get("email") ?? "");
	const password = String(form.get("password") ?? "");
	const user = findDemoUser(email);
	const expected = user ? authEnv[user.passwordEnv] : undefined;
	if (!user || !expected) {
		await passwordsMatch(password, password || "missing");
		return undefined;
	}
	if (!(await passwordsMatch(password, expected))) return undefined;
	return user;
}

async function userFromCookie(
	request: Request,
	authEnv: AuthEnv,
): Promise<DemoUser | undefined> {
	const email = await emailFromSessionCookie(
		request.headers.get("cookie") ?? "",
		authEnv.SESSION_SECRET,
		Math.floor(Date.now() / 1000),
	);
	return email ? findDemoUser(email) : undefined;
}

function authProps(user: DemoUser): AuthProps {
	return {
		userId: user.userId,
		email: user.email,
		name: user.name,
		orgId: user.orgId,
	};
}

function grantedScope(requested: string[]): string[] {
	const allowed = requested.filter((scope) => SCOPES.includes(scope));
	return allowed.length > 0 ? allowed : ["mcp:read"];
}

async function consentResponse(
	request: Request,
	oauth: OAuthHelpers,
	oauthRequest: AuthRequest,
	user: DemoUser,
	authEnv: AuthEnv,
): Promise<Response> {
	const details = await oauth.describeConsent(oauthRequest);
	const consent = await oauth.beginConsent(oauthRequest);
	const scopes = (details.scope.length > 0 ? details.scope : ["mcp:read"])
		.filter((scope) => SCOPES.includes(scope))
		.map(
			(scope) =>
				`<label><input type="checkbox" name="scope" value="${escapeHtml(scope)}" checked> ${escapeHtml(scope)}</label>`,
		)
		.join("<br>");
	const origin = details.clientDomain
		? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
		: "This app registered itself; its name is not verified.";
	const loopback = details.redirectIsLoopback
		? "<p><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>"
		: "";
	const headers = new Headers(consent.headers);
	headers.set("content-type", "text/html; charset=utf-8");
	headers.append(
		"set-cookie",
		await sessionCookie(user.email, authEnv.SESSION_SECRET, Math.floor(Date.now() / 1000)),
	);
	return new Response(
		`<!doctype html>
<meta charset="utf-8">
<title>Authorize ${escapeHtml(details.clientName)}</title>
<main>
<h1>Allow ${escapeHtml(details.clientName)} to access Featureboard?</h1>
<p>Signed in as ${escapeHtml(user.email)} (${escapeHtml(user.orgId)}).</p>
<p>${origin} Access will be sent to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${loopback}
<form method="post" action="${escapeHtml(request.url)}">
  <input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
  ${scopes}
  <p><button name="decision" value="approve" type="submit">Allow</button>
  <button name="decision" value="deny" type="submit">Deny</button></p>
</form>
</main>`,
		{ headers },
	);
}

async function finishConsent(
	request: Request,
	authEnv: AuthEnv,
	oauth: OAuthHelpers,
	form: FormData,
	handle: string,
): Promise<Response> {
	const user = await userFromCookie(request, authEnv);
	if (!user) return loginPage(request, "Sign in again.");
	if (form.get("decision") !== "approve") {
		const denied = await oauth.denyConsent(request, handle);
		return new Response(null, { status: 302, headers: denied.headers });
	}
	const chosen = form.getAll("scope").map(String);
	const approved = await oauth.approveConsent(request, handle, {
		scope: grantedScope(chosen),
	});
	const { redirectTo } = await oauth.completeAuthorization({
		request: approved.request,
		userId: user.userId,
		metadata: {},
		scope: approved.request.scope,
		props: authProps(user),
	});
	approved.headers.set("Location", redirectTo);
	return new Response(null, { status: 302, headers: approved.headers });
}

async function authorize(request: Request, authEnv: AuthEnv): Promise<Response> {
	const oauth = authorizationServer.getOAuthApi(authEnv);
	let oauthRequest: AuthRequest;
	try {
		oauthRequest = await oauth.parseAuthRequest(request.clone());
	} catch (error) {
		if (error instanceof CimdFetchError) {
			return Response.json(
				{ error: "invalid_client", error_description: "Client not found" },
				{ status: 400, headers: { "cache-control": "no-store" } },
			);
		}
		if (!(error instanceof AuthorizationError)) throw error;
		if (error.redirectTo) return Response.redirect(error.redirectTo, 302);
		return new Response(error.description, { status: 400 });
	}

	if (request.method === "POST") {
		const form = await request.formData();
		const handle = form.get("handle");
		if (typeof handle === "string" && handle.length > 0) {
			return finishConsent(request, authEnv, oauth, form, handle);
		}
		const user = await authenticate(authEnv, form);
		if (!user) return loginPage(request, "Email or password is wrong.");
		return consentResponse(request, oauth, oauthRequest, user, authEnv);
	}

	const user = await userFromCookie(request, authEnv);
	if (!user) return loginPage(request);
	return consentResponse(request, oauth, oauthRequest, user, authEnv);
}

export default class AuthServer extends WorkerEntrypoint<AuthEnv> {
	fetch(request: Request) {
		if (new URL(request.url).pathname === "/authorize") {
			return authorize(request, this.env);
		}
		return authorizationServer.fetch(request, this.env, this.ctx);
	}

	validateToken(resource: string, token: string) {
		return authorizationServer.validateToken(resource, token, this.env);
	}
}
