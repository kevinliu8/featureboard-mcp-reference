# Give an MCP client one read from your API

A support assistant asks, “What's the status of T-1?” This starter gives it one tool, `get_ticket({ id })`. Your API decides what the caller can see. It doesn't give the assistant an API key, a choice of organization, or permission to modify tickets.

**Try it.** From the repository root:

```sh
npm ci
npx --no-install vitest run test/byo-api.test.ts
```

The [runnable example](../../test/byo-api.test.ts) connects an MCP client and server in memory. Acme and Globex each have a ticket named T-1; each reader gets their own. No Cloudflare account, model key, database, or running Worker is needed.

**Try a real API.** The public GitHub example uses the same tool and adapter contract, with an unauthenticated GET against GitHub's public issues endpoint (which also returns pull requests). It requires internet access, but no GitHub token, paid service, database, or model key.

```sh
npm run example:github -- 12
# Optional: choose a different public repository at launch, not in tool arguments.
npm run example:github -- 12 kevinliu8/featureboard-mcp-reference
```

The default looks up this repository's PR #12 and returns its number, title and state. A missing or inaccessible ticket returns `found: false`; a rate limit, invalid upstream response or network failure reports a service error. The host fixes the repository before the client connects; only a positive ticket number is accepted, redirects are rejected, and data is validated before returning it. See [the adapter](github-source.ts), [the runnable client](github-demo.ts) and [its offline tests](../../test/byo-github.test.ts). This local demo reads public data only; its fixed reader is **not** proof of authentication, private-repository access or tenant isolation. For a private API, follow the verified identity and permissions guidance below.

**Use it in your server.** Copy [register-ticket-tool.ts](register-ticket-tool.ts) into your TypeScript MCP server (SDK v2, Zod v4). Supply two functions from your application:

```ts
registerTicketTool(server, {
  requireReader: () => auth.requireCurrentReader("tickets:read"),
  findTicket: (reader, id) => tickets.findVisible(reader.userId, reader.orgId, id),
});
```

`auth` and `tickets` stand for your implementations. Resolve the reader for each call from verified request context, not tool arguments. Apply your source system's organization and user permissions in the lookup, validate its data, and map it to `{ orgId, id, title, status }`. Return `null` for missing or inaccessible records; throw for outages. The adapter returns orgId as well; the tool checks the returned orgId and id against the verified reader and requested record, then exposes only id, title, and status to the MCP client on a hit. User-level access remains the adapter's responsibility.

In Featureboard, [the resource Worker](../../src/index.ts) enforces read scope before invoking tools; [requireActor](../../src/actor.ts) resolves identity from that context. This module doesn't set up OAuth, transport, or audit storage. Use synthetic data until your host and adapter enforce and test those boundaries. The default Featureboard server still exposes its original four tools.
