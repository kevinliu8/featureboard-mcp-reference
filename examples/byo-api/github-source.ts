import { z } from "zod";
import type { TicketSource } from "./register-ticket-tool";

// This is a public-data demo, not an authenticated multi-tenant adapter.
// The host fixes the repository; the model can only supply a ticket number.
export function publicGitHubTicketSource(
	repo: string,
	request: typeof fetch = fetch,
): TicketSource {
	const [owner, name, ...extra] = repo.split("/");
	if (
		!owner ||
		!name ||
		extra.length ||
		!/^[A-Za-z0-9-]+$/.test(owner) ||
		!/^[A-Za-z0-9_.-]+$/.test(name) ||
		name === "." ||
		name === ".."
	) {
		throw new Error("Expected a GitHub owner/repo.");
	}
	const repository = `${owner}/${name}`.toLowerCase();
	const origin = `https://api.github.com/repos/${repository}`;
	const rowSchema = z.object({
		number: z.number().int().positive(),
		title: z.string(),
		state: z.enum(["open", "closed"]),
		repository_url: z.string(),
	});
	return {
		requireReader: () => ({ userId: "local-public-reader", orgId: repository }),
		async findTicket(reader, id) {
			if (reader.orgId !== repository || reader.userId !== "local-public-reader") return null;
			if (!/^[1-9][0-9]{0,14}$/.test(id) || !Number.isSafeInteger(Number(id))) return null;
			const response = await request(`${origin}/issues/${id}`, {
				method: "GET",
				headers: {
					Accept: "application/vnd.github+json",
					"User-Agent": "featureboard-mcp-example",
				},
				redirect: "error",
				signal: AbortSignal.timeout(5000),
			});
			if (response.status === 404) return null;
			if (!response.ok) throw new Error("GitHub request failed.");
			const row = rowSchema.parse(await response.json());
			if (row.repository_url.toLowerCase() !== origin || String(row.number) !== id)
				return null;
			return { orgId: repository, id, title: row.title, status: row.state };
		},
	};
}
