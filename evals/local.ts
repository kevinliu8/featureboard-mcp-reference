import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { seedSql } from "../src/seed-sql.ts";
const wrangler = path.resolve("node_modules/wrangler/bin/wrangler.js");
export async function startLocal() {
	// Dedicated disposable persistence: never reset the developer's local database.
	const directory = mkdtempSync(path.join(tmpdir(), "featureboard-eval-"));
	const children: ChildProcess[] = [];
	const command = (args: string[]) =>
		execFileSync(process.execPath, [wrangler, ...args], {
			encoding: "utf8",
			env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
			stdio: ["ignore", "pipe", "pipe"],
		});
	const sql = (query: string) => {
		const output = command([
			"d1",
			"execute",
			"featureboard",
			"--local",
			"--persist-to",
			directory,
			"--command",
			query,
			"--json",
		]);
		const results = JSON.parse(output) as Array<{
			results: Record<string, any>[];
			success: boolean;
		}>;
		if (results.some((result) => !result.success)) throw new Error("D1 query failed");
		return results;
	};
	const close = async () => {
		await Promise.all(
			children.map(
				(child) =>
					new Promise<void>((resolve) => {
						if (child.exitCode !== null || child.signalCode !== null) return resolve();
						const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
						child.once("exit", () => {
							clearTimeout(timer);
							resolve();
						});
						child.kill("SIGTERM");
					}),
			),
		);
		rmSync(directory, { recursive: true, force: true });
	};
	try {
		for (const port of [8788, 8789]) {
			try {
				await fetch(`http://localhost:${port}`, { signal: AbortSignal.timeout(500) });
			} catch (error) {
				if ((error as any).cause?.code === "ECONNREFUSED") continue;
				throw error;
			}
			throw new Error(`Port ${port} is occupied. Stop npm run dev before running evals.`);
		}
		command([
			"d1",
			"migrations",
			"apply",
			"featureboard",
			"--local",
			"--persist-to",
			directory,
		]);
		let logs = "";
		const startWorker = (config: string) => {
			const args = [wrangler, "dev", "-c", config, "--persist-to", directory];
			if (config.startsWith("auth/"))
				args.push(
					"--var",
					"ALICE_PASSWORD:acme-demo",
					"--var",
					"GUS_PASSWORD:globex-demo",
					"--var",
					"SESSION_SECRET:eval-only-session-secret-32-bytes-long",
				);
			const child = spawn(process.execPath, args, {
				stdio: ["ignore", "pipe", "pipe"],
				env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
			});
			children.push(child);
			child.stdout!.on("data", (data) => {
				logs = (logs + data).slice(-10000);
			});
			child.stderr!.on("data", (data) => {
				logs = (logs + data).slice(-10000);
			});
			return child;
		};
		const deadline = Date.now() + 60000;
		const waitFor = async (url: string) => {
			while (Date.now() <= deadline) {
				if (children.some((child) => child.exitCode !== null || child.signalCode !== null))
					throw new Error(`Local Workers failed to start: ${logs}`);
				try {
					const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
					if (response.ok) return;
				} catch {
					/* Worker is still starting. */
				}
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
			throw new Error(`Local Workers failed to start: ${logs}`);
		};
		startWorker("auth/wrangler.jsonc");
		// Both Workers share D1 persistence. Wait for auth's startup migrations
		// to finish before the resource Worker opens the same SQLite database.
		await waitFor("http://localhost:8789/.well-known/oauth-authorization-server");
		startWorker("wrangler.jsonc");
		while (true) {
			if (
				children.some((child) => child.exitCode !== null || child.signalCode !== null) ||
				Date.now() > deadline
			)
				throw new Error(`Local Workers failed to start: ${logs}`);
			try {
				const responses = await Promise.all([
					fetch("http://localhost:8789/.well-known/oauth-authorization-server", {
						signal: AbortSignal.timeout(1000),
					}),
					fetch("http://localhost:8788/.well-known/oauth-protected-resource/mcp", {
						signal: AbortSignal.timeout(1000),
					}),
				]);
				if (responses.every((response) => response.ok)) break;
			} catch {
				/* Workers are still starting. */
			}
			await new Promise((resolve) => setTimeout(resolve, 250));
		}
		return {
			sql,
			close,
			reset: () =>
				sql(
					"DELETE FROM audit_log; DELETE FROM confirmation_tokens; DELETE FROM drafts; DELETE FROM feature_requests; DELETE FROM orgs; " +
						seedSql(),
				),
		};
	} catch (error) {
		await close();
		throw error;
	}
}
