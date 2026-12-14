// Preview an account credit, confirm it, then read it back from the audit log.
//
// Start the local Workers first (`npm run dev`), then in a second terminal:
//
//   npm run example:credit
//
// The script stops after the preview and asks you to type "yes" before it
// commits. Pass --yes to skip the prompt (CI does this).
import { createInterface } from "node:readline/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { authorize, resource } from "../evals/oauth.ts";

interface CreditResult {
	refused?: boolean;
	message?: string;
	org?: string;
	amount_cents?: number;
	reason?: string;
	balance_before_cents?: number;
	balance_after_cents?: number;
	confirmation_token?: string;
	expires_at?: string;
	committed?: boolean;
}

const autoConfirm = process.argv.includes("--yes");
const credit = { amount_cents: 2500, reason: "SLA miss on the November export job" };
const dollars = (cents = 0) => `$${(cents / 100).toFixed(2)}`;

async function main() {
	// A real MCP client opens the sign-in page in a browser, like Inspector does in
	// the README. Here the demo sign-in form is filled in for Alice (Acme) so the
	// example runs without a browser. It asks for read and write scopes.
	const token = await authorize("alice", "mcp:read mcp:write");

	const client = new Client({ name: "featureboard-credit-example", version: "0.1.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(resource), {
			requestInit: { headers: { Authorization: `Bearer ${token}` } },
		}),
	);

	try {
		const { tools } = await client.listTools();
		console.log(`Connected. Tools: ${tools.map((tool) => tool.name).join(", ")}`);

		// Step 1: preview. Nothing posts yet; the server hands back a single-use token.
		const preview = (await client.callTool({ name: "apply_account_credit", arguments: credit }))
			.structuredContent as CreditResult;
		if (preview.refused || !preview.confirmation_token) {
			throw new Error(`Preview refused: ${preview.message ?? "no confirmation token"}`);
		}
		console.log(
			[
				"",
				"Credit preview (not posted yet)",
				`  org:      ${preview.org}`,
				`  amount:   ${dollars(preview.amount_cents)}`,
				`  reason:   ${preview.reason}`,
				`  balance:  ${dollars(preview.balance_before_cents)} -> ${dollars(preview.balance_after_cents)}`,
				`  expires:  ${preview.expires_at}`,
				"",
			].join("\n"),
		);

		// Step 2: a person says yes. The server only checks the token; showing the
		// preview and getting the yes is the client's job.
		if (!autoConfirm) {
			if (!process.stdin.isTTY)
				throw new Error("No terminal to confirm in. Re-run with --yes.");
			const prompt = createInterface({ input: process.stdin, output: process.stdout });
			const answer = await prompt.question('Type "yes" to post this credit: ');
			prompt.close();
			if (answer.trim().toLowerCase() !== "yes") {
				console.log("Not posted. The token expires on its own.");
				return;
			}
		}

		// Step 3: commit with the same amount, reason and token.
		const committed = (
			await client.callTool({
				name: "apply_account_credit",
				arguments: { ...credit, confirmation_token: preview.confirmation_token },
			})
		).structuredContent as CreditResult;
		if (!committed.committed)
			throw new Error(`Commit refused: ${committed.message ?? "unknown"}`);
		console.log(`Posted. New balance: ${dollars(committed.balance_after_cents)}`);

		// Step 4: the audit log, with the same bearer token. It is an HTML page; this
		// pulls the tool and outcome columns out of its rows.
		const audit = await fetch(new URL("/audit", resource), {
			headers: { Authorization: `Bearer ${token}` },
		});
		if (!audit.ok) throw new Error(`Audit page returned HTTP ${audit.status}`);
		const rows = [...(await audit.text()).matchAll(/<tr>\s*([\s\S]*?)<\/tr>/g)]
			.map((match) => [...match[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]))
			.filter((cells) => cells.length >= 5);
		const creditRows = rows.filter((cells) => cells[2] === "apply_account_credit");
		console.log("\nAudit log (this user's credit calls):");
		for (const cells of creditRows) {
			const time = cells[1].replace(/<[^>]+>/g, "");
			console.log(`  #${cells[0]}  ${time}  ${cells[3]}  ${cells[4]} cents`);
		}
		if (!creditRows.some((cells) => cells[3] === "committed")) {
			throw new Error("Audit log does not show the committed credit");
		}
	} finally {
		await client.close();
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});
