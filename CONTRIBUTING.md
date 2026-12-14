# Contributing

Featureboard MCP is a sandbox reference implementation, not a production service. Contributions that keep the quickstart runnable and the guardrails honest are welcome.

## Develop

Node.js 22 or newer (24 recommended).

```sh
npm ci
cp auth/.dev.vars.example auth/.dev.vars
npm run db:migrate
npm test
```

`npm test` is keyless: unit tests plus a dry run of the eval paths. It does not call a model and does not produce a model eval score. Do not commit `.dev.vars`, `.env` files, eval results, or real credentials or customer data. Demo accounts use `.test` addresses and sandbox data only.

## Pull requests

- Keep changes scoped; explain the guardrail or quickstart path affected.
- Add or update tests for auth scoping, confirmation, or audit behaviour changes.
- State clearly in the PR if a change alters what the server enforces versus what the client is responsible for (for example, showing a credit preview and getting a human yes).
