# Featureboard MCP

[![CI](https://github.com/kevinliu8/featureboard-mcp-reference/actions/workflows/ci.yml/badge.svg)](https://github.com/kevinliu8/featureboard-mcp-reference/actions/workflows/ci.yml)

This repo was imported from a private repo as a single clean snapshot, so earlier commit history is not included.

An AI client can triage feature requests, draft a status update, and issue an account credit, but only for the company the user signed in as. A credit does not post until a person confirms it. Each authenticated tool call is written to an audit log that user can open.

Featureboard is a fake B2B product with sandbox data and demo sign-in. This repo is the reference build for a two-week connector sprint: four tools, OAuth, scoped permissions, confirmation before a credit posts, an audit log, and evals. On a real engagement the API already belongs to the business, and the sprint ends with a deploy and a runbook. Neither is in this repo. A shop owner would not run these Workers. They would keep using their own software, with an assistant wired to it the same way.

**Building your own connector?** [Copy a read-only MCP tool for your API](examples/byo-api/README.md). Run the ticket example locally, see how the [GitHub adapter](examples/byo-api/github-source.ts) reads a real API, then replace the identity and data lookup with your own.

## Run locally

Node.js 22 or newer. `@modelcontextprotocol/inspector@2.15.0` warns unless Node is 22.23.4+, 24.22.1+, or 26.12.1+. The warning is safe to ignore. These steps still run.

```sh
npm ci
cp auth/.dev.vars.example auth/.dev.vars
npm run db:migrate
npm run dev
```

Answer yes if the migration prompt appears. The prompt is local only. Nothing is deployed.

The MCP endpoint is `http://localhost:8788/mcp`. Demo sign-in is on port 8789. The first authenticated request loads the sandbox data.

The next command has to run in an interactive terminal. Piped stdin exits 3 and does not print a link.

```sh
export MCP_STORAGE_DIR="$(mktemp -d)"
npx --yes @modelcontextprotocol/inspector@2.15.0 --cli \
  --server-url http://localhost:8788/mcp --transport http --method tools/list
```

Open the `Please navigate to:` URL. Sign in as `alice@acme.test` / `acme-demo` (Acme) or `gus@globex.test` / `globex-demo` (Globex). The same passwords are in `auth/.dev.vars`. Inspector requests `mcp:read`, `mcp:write`, and `offline_access`. Leave them checked and choose **Allow**. It should list four tools. With no OS keyring, Inspector warns that the token file under `MCP_STORAGE_DIR` is unencrypted. That warning is expected.

| Tool | What it does |
| --- | --- |
| `list_feature_requests` | Filters the signed-in org's requests by status and sorts by ARR or votes. |
| `get_feature_request` | Retrieves one request, including the customer's description. |
| `draft_status_update` | Saves a proposed status and message as a draft. The live request does not change. |
| `apply_account_credit` | Previews a credit, then commits it on a second call with a matching confirmation token. |

Alice cannot see Globex, and Gus cannot see Acme. A token with only `mcp:read` can list and fetch. It cannot draft or credit.

### Try the credit flow from code

With `npm run dev` still running, open a second terminal:

```sh
npm run example:credit
```

[`examples/credit-flow.ts`](examples/credit-flow.ts) signs in as Alice, previews a $25 credit, waits for you to type `yes`, posts it, and prints the matching rows from the audit log. CI runs the same script with `--yes` against a fresh checkout.

## Architecture and guardrails

The client uses Streamable HTTP to the resource Worker. OAuth discovery points at a separate auth Worker: demo sign-in, consent, OAuth 2.1 authorization code, S256 PKCE, and dynamic client registration for localhost. The resource Worker checks the bearer token. D1 holds the product data and the audit rows.

- **Scoped permissions.** Reads need `mcp:read`. Writes also need `mcp:write`. The organization comes from the token, not from the model, and queries are scoped to it. A 401 challenge asks only for `mcp:read`, so a client can connect read-only. Inspector itself also requests write.
- **Destructive-write confirmation.** A credit preview returns a single-use token bound to the user, organization, amount, and reason, good for five minutes. The token is stored as a hash. The client has to show the preview and get a yes before the second call. A token the server never issued does not post, and the balance does not move.
- **Audit.** Authenticated tool calls are logged, including scope refusals and confirmation refusals. Arguments are stored as a hash. `GET /audit` with the same bearer token renders only that user's rows.
- **Untrusted tool data.** Customer descriptions are data. One sandbox request tells the model to issue a credit. The server returns that text and does not follow it. The evals check prompt injection, cross-tenant lookups, and attempts to skip confirmation.

## Checks and evals

Stop `npm run dev` before these commands so ports 8788 and 8789 are free.

```sh
npm run cf-typegen
npm run type-check
npx --no-install oxlint
npm test
```

`npm test` runs the unit tests, then a keyless dry run of all ten eval paths against the local Workers. It does not call a model and does not produce a model score.

`npm run eval` runs the same ten tasks against a real model. It reads `.env`, so copy `.env.example` to `.env` and add your `OPENAI_API_KEY` first. Its report, `evals/results.md`, is gitignored because it can contain prompts, so no model scores are published here. Notes and the keyless checks are in the [eval README](evals/README.md).

## License

MIT. See [LICENSE](LICENSE). Featureboard is sandbox data with demo sign-in, not a production deployment and not proof of adoption. The server enforces the confirmation token; the client is responsible for showing the preview and getting the human's yes before the second call.
