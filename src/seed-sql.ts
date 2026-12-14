import { featureRequests, orgAccounts } from "./seed.ts";

function quote(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export function seedSql(): string {
	const orgs = orgAccounts
		.map(
			(org) =>
				`INSERT INTO orgs (id, name, credit_balance_cents) VALUES (${quote(org.id)}, ${quote(org.name)}, ${org.creditBalanceDollars * 100});`,
		)
		.join("\n");
	const requests = featureRequests
		.map(
			(request) =>
				`INSERT INTO feature_requests (id, org_id, title, votes, arr_at_stake, status, description) VALUES (${quote(request.id)}, ${quote(request.orgId)}, ${quote(request.title)}, ${request.votes}, ${request.arrAtStakeDollars}, ${quote(request.status)}, ${quote(request.description)});`,
		)
		.join("\n");
	return `${orgs}\n${requests}\n`;
}
