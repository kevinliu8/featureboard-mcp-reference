import { AsyncLocalStorage } from "node:async_hooks";
import { getMcpAuthContext } from "agents/mcp/server";
import { orgIds, type OrgId } from "./seed";

const scopeStore = new AsyncLocalStorage<readonly string[]>();

export const writeTools = ["draft_status_update", "apply_account_credit"] as const;

export function withScopes<T>(scopes: readonly string[], fn: () => T): T {
	return scopeStore.run(scopes, fn);
}

export function isOrgId(value: unknown): value is OrgId {
	return typeof value === "string" && (orgIds as readonly string[]).includes(value);
}

export function authenticatedOrgId(): OrgId | undefined {
	const orgId = getMcpAuthContext()?.props.orgId;
	return isOrgId(orgId) ? orgId : undefined;
}

export function requireActor(): { userId: string; orgId: OrgId } {
	const userId = getMcpAuthContext()?.props.userId;
	const orgId = authenticatedOrgId();
	if (typeof userId !== "string" || userId.length === 0 || !orgId) {
		throw new Error("Authenticated user is required");
	}
	return { userId, orgId };
}

export function requireWriteScope(): void {
	const scopes = scopeStore.getStore();
	if (!scopes?.includes("mcp:write")) {
		throw new Error("insufficient_scope");
	}
}
