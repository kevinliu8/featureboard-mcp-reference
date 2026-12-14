import type { AuditRow } from "./store";

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function auditPage(email: string, rows: readonly AuditRow[]): Response {
	const body = rows
		.map(
			(row) => `<tr>
<td>${row.id}</td>
<td><time datetime="${escapeHtml(row.createdAt)}">${escapeHtml(row.createdAt.replace("T", " ").replace(/\.\d{3}Z$/, ""))}</time></td>
<td>${escapeHtml(row.tool)}</td>
<td>${escapeHtml(row.outcome)}</td>
<td>${row.amountCents == null ? "" : escapeHtml(String(row.amountCents))}</td>
<td>${escapeHtml(row.argsSha256)}</td>
</tr>`,
		)
		.join("");
	return new Response(
		`<!doctype html>
<meta charset="utf-8">
<title>Featureboard audit</title>
<main>
<h1>Audit</h1>
<p>Signed in as ${escapeHtml(email)}.</p>
<table>
<thead><tr><th>Id</th><th>Time (UTC)</th><th>Tool</th><th>Outcome</th><th>Amount (cents)</th><th>Args hash</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
</main>`,
		{ headers: { "content-type": "text/html; charset=utf-8" } },
	);
}
