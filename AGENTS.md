# Working on Memora

## Boundaries

- `src/core`: JSON and surface types; no framework, database, browser, or protocol adapter imports.
- `src/application`: pure application rules; depend on core and explicit ports, never server adapters.
- `src/a2ui`: official schemas, catalog, bounded validation/bindings/state transitions. No React, Next.js, browser, or database APIs.
- `src/server`: authentication, PostgreSQL transactions, HTTP orchestration, SSE, and Web Push. API routes delegate here.
- `src/client`: IndexedDB, reconciliation, browser API access. No server imports.
- `src/components`: React presentation. Surface documents select only registered components.
- `examples`: synthetic producer documents. Never implement dedicated domain pages for examples.

Prefer focused modules, strict TypeScript, explicit public types, and composition. Do not add trivial forwarding packages. Run `bun run boundaries` after changing imports. Add dependencies only when a demonstrated requirement needs them; pin compatible versions and commit the lockfile.

## Catalog and contracts

Component definitions in `src/a2ui/catalog.ts` are the discovery and validation source. To add a component, define its schema, description, accessibility requirements, defaults and valid example; add its reviewed renderer; add contract and rendering tests; run `bun run generate:validators`. Commit the generated JavaScript and declarations. Never compile Ajv schemas in the browser: production CSP prohibits runtime code generation.

Preserve official A2UI 1.0 message semantics. Metadata belongs in the Memora publication envelope. Additive optional contract changes still need compatibility tests; breaking changes require a new catalog version/identifier and explicit migration/restoration behavior. Keep discovery and OpenAPI synchronized with executable definitions.

Do not reintroduce the official 0.16.1 runtime's vulnerable Zod 3 dependency or force a major override without a complete nested-rendering compatibility proof. Preserve upstream licenses and schema checksums.

## Security and data

Treat messages, bindings, and data as hostile. Validate before persistence and rendering. Preserve payload, graph, expansion, collection, and text budgets. No raw HTML, scripts, arbitrary CSS, external URLs, eval, dynamic payload-controlled imports, or backend actions. Keep CSRF Origin checks, hashed credentials, producer isolation, revision checks and transaction-bound idempotency. Never log secrets or entire documents.

PostgreSQL is authoritative; IndexedDB is a private device cache. Never label stale data current. Test logout, session expiry, reconnect, out-of-order events and cross-tab behavior when touching sync/auth.

Keep `.env*`, credentials, backups, screenshots containing personal data, and private plans out of Git. `.memora-work/` is ignored scratch space. Do not push, deploy to a real VPS, select a license, change visibility, or send messages without the required user authorization.

## Verification and definition of done

Write failing tests first for critical behavior. Use a disposable PostgreSQL database for integration tests; browser setup resets only a database named with `e2e`. Never silently skip a required check and call it passed.

Before committing:

```sh
bun run generate:validators
bun run format:check
bun run lint
bun run typecheck
bun run boundaries
bun run test
bun run test:deployment
bun run test:integration
bun run build
bun run test:e2e
bun audit --audit-level=high
```

Set `TEST_DATABASE_URL` and `E2E_DATABASE_URL` for the isolated databases. Run relevant Docker/backup/restore checks after infrastructure changes. Review staged files for secrets and internal documents. Document material limitations, update public docs to match behavior, and include actual validation evidence. Physical-device or hosted verification must be stated only when performed. Do not broaden repeat testing after unchanged passing checks without a reason.

For deployment or release changes, also run ShellCheck and shfmt on deployment scripts, actionlint on workflows, validate production Compose with synthetic values, and exercise release packaging with disposable fixtures. The release policy in `release-policy.json` must describe only migration and rollback compatibility actually verified for that release. The generated manifest and deployment bundle must retain their strict file and integrity contracts. Release assets and OCI images are unpublished until the owner authorizes publication; sample repository URLs are placeholders.
