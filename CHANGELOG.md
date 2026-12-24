# Changelog

Notable changes to this project. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Bring-your-own-API starter in `examples/byo-api`: a read-only `get_ticket` tool to copy into your own MCP server, with in-memory tests for scoped reads and mismatched adapter results.
- `.env.example` for the model eval settings. `EVAL_RUNS` now accepts any positive integer.

### Changed

- `npm run eval` loads its settings from `.env`.
- TypeScript 7, plus routine dependency updates.

### Fixed

- The dry evals start the auth Worker before the resource Worker, so the two no longer race on the shared local database.
- The draft-update eval prompt states the exact message to save.

## [0.1.0] - 2026-12-14

First tagged release: a stranger can clone the repo, follow the README, and drive the credit flow end to end.

### Added

- MCP server with four tools: `list_feature_requests`, `get_feature_request`, `draft_status_update`, and `apply_account_credit`.
- Separate auth Worker: demo sign-in, consent, OAuth 2.1 authorization code with S256 PKCE, and dynamic client registration for localhost.
- `mcp:read` and `mcp:write` scopes, with every query scoped to the organization in the token.
- Two-step credit: a preview returns a single-use confirmation token bound to the user, organization, amount, and reason, and only a matching token posts the credit.
- Audit log of authenticated tool calls, including scope and confirmation refusals, viewable at `GET /audit` with the same bearer token.
- Unit tests and a keyless dry run of all ten eval paths (`npm test`), plus a model eval harness (`npm run eval`).
- TypeScript client example, `examples/credit-flow.ts` (`npm run example:credit`): previews a credit, asks for a yes, commits it, and reads it back from the audit log.
- CI on every push and pull request, and weekly: type-check, lint, tests and dry evals on Node 22 and 24, plus the README quickstart from a clean checkout with the client example run against it.
- Dependabot for npm packages and GitHub Actions, weekly.
- This changelog.

[Unreleased]: https://github.com/kevinliu8/featureboard-mcp-reference/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/kevinliu8/featureboard-mcp-reference/releases/tag/v0.1.0
