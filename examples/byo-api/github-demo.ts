import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { registerTicketTool } from "./register-ticket-tool";
import { publicGitHubTicketSource } from "./github-source";

async function main() {
	const [id = "12", repo = "kevinliu8/featureboard-mcp-reference"] = process.argv.slice(2);
	const server = new McpServer({ name: "public-github-tickets", version: "1.0.0" });
	const client = new Client({ name: "github-demo", version: "1.0.0" });
	registerTicketTool(server, publicGitHubTicketSource(repo));
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	try {
		await server.connect(serverSide);
		await client.connect(clientSide);
		const result = await client.callTool({ name: "get_ticket", arguments: { id } });
		if (result.isError) {
			console.error(JSON.stringify(result.content));
			process.exitCode = 1;
		} else {
			console.log(JSON.stringify(result.structuredContent, null, 2));
		}
	} finally {
		await client.close();
		await server.close();
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : "GitHub example failed.");
	process.exitCode = 1;
});
