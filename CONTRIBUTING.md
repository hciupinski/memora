# Contributing

Start with the README quick start and the architecture rules in [AGENTS.md](AGENTS.md). Use Node 24 and the pinned Bun version. Install from the lockfile; use synthetic data and a disposable local database.

Keep changes focused. Explain the user-visible problem, resulting behavior, and validation in a pull request. Tests for protocol, authorization, revisions, and offline behavior should demonstrate the failure before the fix. Rebuild generated validators whenever catalog definitions change.

Run `bun run check`, the PostgreSQL integration suite, `bun run build`, and relevant Playwright tests before proposing a change. Dependency changes also require `bun audit --audit-level=high`, compatibility checks, and an updated lockfile. Do not accept a high or critical advisory silently. Refresh immutable container and Action pins deliberately.

Do not commit local environments, tokens, private surfaces, backups, or internal plans. See [SECURITY.md](SECURITY.md) for security reports. The project license is awaiting the owner's decision; obtain the owner's agreement before submitting contributions for redistribution.
