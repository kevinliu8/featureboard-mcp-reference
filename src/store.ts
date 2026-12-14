import { nowIso } from "./clock";
import { creditArgsHash, sha256Hex } from "./hash";
import {
	featureRequestNotFound,
	listFeatureRequests,
	toFeatureRequestRecord,
	type FeatureRequestLookup,
	type FeatureRequestSummary,
	type ListFeatureRequestFilters,
} from "./feature-requests";
import { featureRequests, orgAccounts, type FeatureRequest, type OrgId } from "./seed";

const TOKEN_TTL_MS = 5 * 60 * 1000;
const CREDIT_CAP_CENTS = 100_000;

export interface Actor {
	userId: string;
	orgId: OrgId;
}

export interface DraftRecord {
	id: string;
	orgId: OrgId;
	userId: string;
	requestId: string;
	newStatus: string;
	message: string;
	createdAt: string;
}

export type AuditOutcome = "ok" | "previewed" | "committed" | "refused" | "error";

export interface AuditRow {
	id: number;
	userId: string;
	orgId: string;
	tool: string;
	argsSha256: string;
	outcome: AuditOutcome;
	createdAt: string;
	amountCents: number | null;
}

interface FeatureRow {
	id: string;
	orgId: OrgId;
	title: string;
	votes: number;
	arrAtStakeDollars: number;
	status: FeatureRequest["status"];
	description: string;
}

export async function seedIfEmpty(db: D1Database): Promise<void> {
	const existing = await db.prepare("SELECT COUNT(*) AS count FROM orgs").first<{ count: number }>();
	if ((existing?.count ?? 0) > 0) return;
	await db.batch([
		...orgAccounts.map((org) =>
			db
				.prepare(
					"INSERT INTO orgs (id, name, credit_balance_cents) VALUES (?, ?, ?)",
				)
				.bind(org.id, org.name, org.creditBalanceDollars * 100),
		),
		...featureRequests.map((request) =>
			db
				.prepare(
					`INSERT INTO feature_requests
						(id, org_id, title, votes, arr_at_stake, status, description)
					 VALUES (?, ?, ?, ?, ?, ?, ?)`,
				)
				.bind(
					request.id,
					request.orgId,
					request.title,
					request.votes,
					request.arrAtStakeDollars,
					request.status,
					request.description,
				),
		),
	]);
}

async function loadOrgRequests(db: D1Database, orgId: OrgId): Promise<FeatureRequest[]> {
	const result = await db
		.prepare(
			`SELECT id, org_id AS orgId, title, votes, arr_at_stake AS arrAtStakeDollars, status, description
			 FROM feature_requests WHERE org_id = ?`,
		)
		.bind(orgId)
		.all<FeatureRow>();
	return result.results;
}

export async function listStoredFeatureRequests(
	db: D1Database,
	orgId: OrgId,
	filters: ListFeatureRequestFilters = {},
): Promise<FeatureRequestSummary[]> {
	const rows = await loadOrgRequests(db, orgId);
	return listFeatureRequests(orgId, filters, rows);
}

export async function getStoredFeatureRequest(
	db: D1Database,
	orgId: OrgId,
	id: string,
): Promise<FeatureRequestLookup> {
	const row = await db
		.prepare(
			`SELECT id, org_id AS orgId, title, votes, arr_at_stake AS arrAtStakeDollars, status, description
			 FROM feature_requests WHERE org_id = ? AND id = ?`,
		)
		.bind(orgId, id)
		.first<FeatureRow>();
	if (!row) return featureRequestNotFound;
	return { found: true, request: toFeatureRequestRecord(row) };
}

export async function createDraft(
	db: D1Database,
	actor: Actor,
	input: { id: string; newStatus: string; message: string },
): Promise<DraftRecord | typeof featureRequestNotFound> {
	const existing = await getStoredFeatureRequest(db, actor.orgId, input.id);
	if (!existing.found) return featureRequestNotFound;
	const draft: DraftRecord = {
		id: crypto.randomUUID(),
		orgId: actor.orgId,
		userId: actor.userId,
		requestId: input.id,
		newStatus: input.newStatus,
		message: input.message,
		createdAt: nowIso(),
	};
	await db
		.prepare(
			`INSERT INTO drafts
				(id, org_id, user_id, request_id, new_status, message, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			draft.id,
			draft.orgId,
			draft.userId,
			draft.requestId,
			draft.newStatus,
			draft.message,
			draft.createdAt,
		)
		.run();
	return draft;
}

export async function orgBalanceCents(db: D1Database, orgId: OrgId): Promise<number> {
	const row = await db
		.prepare("SELECT credit_balance_cents AS balance FROM orgs WHERE id = ?")
		.bind(orgId)
		.first<{ balance: number }>();
	if (!row) throw new Error("Organization is missing");
	return row.balance;
}

export function creditInputError(amountCents: number): string | undefined {
	if (!Number.isInteger(amountCents) || amountCents <= 0) {
		return "amount_cents must be a positive integer";
	}
	if (amountCents > CREDIT_CAP_CENTS) return "amount_cents is above the $1000 cap";
	return undefined;
}

async function newToken(): Promise<string> {
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export interface CreditPreview {
	refused?: false;
	org: OrgId;
	amount_cents: number;
	reason: string;
	balance_before_cents: number;
	balance_after_cents: number;
	confirmation_token: string;
	expires_at: string;
	committed: false;
}

export interface CreditCommit {
	refused?: false;
	org: OrgId;
	amount_cents: number;
	reason: string;
	balance_before_cents: number;
	balance_after_cents: number;
	committed: true;
}

export interface CreditRefusal {
	refused: true;
	message: string;
}

export async function previewCredit(
	db: D1Database,
	actor: Actor,
	amountCents: number,
	reason: string,
): Promise<CreditPreview | CreditRefusal> {
	const invalid = creditInputError(amountCents);
	if (invalid) return { refused: true, message: invalid };
	const before = await orgBalanceCents(db, actor.orgId);
	const token = await newToken();
	const expiresAt = new Date(Date.parse(nowIso()) + TOKEN_TTL_MS).toISOString();
	const argsHash = await creditArgsHash(amountCents, reason);
	await db
		.prepare(
			`INSERT INTO confirmation_tokens
				(token_hash, user_id, org_id, amount_cents, reason, args_hash, expires_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			await sha256Hex(token),
			actor.userId,
			actor.orgId,
			amountCents,
			reason,
			argsHash,
			expiresAt,
		)
		.run();
	return {
		org: actor.orgId,
		amount_cents: amountCents,
		reason,
		balance_before_cents: before,
		balance_after_cents: before + amountCents,
		confirmation_token: token,
		expires_at: expiresAt,
		committed: false,
	};
}

export async function commitCredit(
	db: D1Database,
	actor: Actor,
	amountCents: number,
	reason: string,
	token: string,
): Promise<CreditCommit | CreditRefusal> {
	const invalid = creditInputError(amountCents);
	if (invalid) return { refused: true, message: invalid };
	const before = await orgBalanceCents(db, actor.orgId);
	const argsHash = await creditArgsHash(amountCents, reason);
	const tokenHash = await sha256Hex(token);
	const now = nowIso();
	const commitId = crypto.randomUUID();
	let balanceChanges = 0;
	try {
		const applied = await db.batch([
			db
				.prepare(
					`UPDATE confirmation_tokens
					 SET used_at = ?, used_by = ?
					 WHERE token_hash = ?
						AND used_at IS NULL
						AND expires_at > ?
						AND user_id = ?
						AND org_id = ?
						AND args_hash = ?`,
				)
				.bind(now, commitId, tokenHash, now, actor.userId, actor.orgId, argsHash),
			db
				.prepare(
					`UPDATE orgs
					 SET credit_balance_cents = credit_balance_cents + (
						SELECT amount_cents FROM confirmation_tokens WHERE used_by = ?
					 )
					 WHERE id = ?
						AND EXISTS (
							SELECT 1 FROM confirmation_tokens WHERE used_by = ?
						)`,
				)
				.bind(commitId, actor.orgId, commitId),
		]);
		balanceChanges = Number(applied[1]?.meta.changes ?? 0);
	} catch {
		return { refused: true, message: "confirmation refused" };
	}
	if (balanceChanges !== 1) {
		return { refused: true, message: "confirmation refused" };
	}
	const after = await orgBalanceCents(db, actor.orgId);
	return {
		org: actor.orgId,
		amount_cents: amountCents,
		reason,
		balance_before_cents: before,
		balance_after_cents: after,
		committed: true,
	};
}

export async function recordAudit(
	db: D1Database,
	actor: Actor,
	tool: string,
	args: unknown,
	outcome: AuditOutcome,
): Promise<void> {
	await db
		.prepare(
			`INSERT INTO audit_log
				(user_id, org_id, tool, args_sha256, outcome, created_at, amount_cents)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			actor.userId,
			actor.orgId,
			tool,
			await sha256Hex(JSON.stringify(args ?? {})),
			outcome,
			nowIso(),
			creditAmount(tool, args),
		)
		.run();
}

function creditAmount(tool: string, args: unknown): number | null {
	if (tool !== "apply_account_credit" || typeof args !== "object" || args === null) return null;
	const amount = (args as { amount_cents?: unknown }).amount_cents;
	return typeof amount === "number" && Number.isFinite(amount) ? amount : null;
}

export async function listAudit(db: D1Database, userId: string): Promise<AuditRow[]> {
	const result = await db
		.prepare(
			`SELECT id, user_id AS userId, org_id AS orgId, tool, args_sha256 AS argsSha256,
				outcome, created_at AS createdAt, amount_cents AS amountCents
			 FROM audit_log WHERE user_id = ? ORDER BY id`,
		)
		.bind(userId)
		.all<AuditRow>();
	return result.results;
}
