# Local verification report

Updated on **2026-11-28**. This report distinguishes distribution verification, Bun migration checks and earlier pnpm-era verification. Neither is evidence of a hosted deployment, a GitHub Actions execution, or physical-device acceptance.

## Distribution verification

The current application unit and contract suite passed **39 tests**, and the isolated PostgreSQL integration suite passed **11 tests**. The browser suite passed **14 tests** with **2 intentional skips** across Chromium and WebKit against a diagnostic Webpack production build. The standard host `bun run build` failed when a Turbopack CSS worker could not bind a local port (`EPERM`); a standard production Docker build succeeded. The post-fix Linux deployment fixture suite passed **72 tests**, with no skips, using GNU tar and flock in a disposable container; Docker and preflight interactions in those fixtures were mocked. An independent review found no remaining issues in its final scoped review; hosted CI and a clean Linux host installation were not run.

The final runtime source was built as a local native ARM64 image and an emulated AMD64 image. Pinned Trivy scans of both reported zero high or critical findings with unfixed findings included. The image IDs are local evidence, not registry references:

| Local build    | Local image ID                                                            |
| -------------- | ------------------------------------------------------------------------- |
| Native ARM64   | `sha256:d757a881dc3a88c46d15cc002a6cb1c60d524c7fcfe557fbf14af338e11ab9d7` |
| Emulated AMD64 | `sha256:489d2c0efe9d105c1f2b5deebd81a69b9518b0daba94f6f8ce596b616fd9d84d` |

A disposable native ARM64 Compose/PostgreSQL lifecycle exercised installation and retry, update and no-op, one injected readiness failure and same-target resume, incompatible rollback refusal, compatible rollback, owner authentication, synthetic A2UI and producer data, backup and isolated restore, fresh-host-style recovery with source services stopped, and targeted purge. In a separate recovery run, a backup archive with a substituted launcher and extra Compose service and recomputed checksums did not replace the independently verified release tooling; all 14 restored tooling files matched the verified bundle. This does not authenticate backup data or configuration. A derivative test image applied a synthetic migration 003, failed migration 004, and restored the pre-upgrade checkpoint separately while preserving the source ledger. The local harness used synthetic image reference mapping and macOS shims for Linux utilities; it does not prove a hosted registry or clean Linux host. A separate emulated AMD64 run exercised startup, authentication, readiness and credential/VAPID helpers, not a full AMD64 lifecycle.

A native ARM64 source-built legacy adoption smoke test exercised the existing project and PostgreSQL volume, local image, original credentials, custom binding and producer. It injected migration failure, refused a second adoption target, retried the original target, and recovered a legacy checkpoint into a separate project with owner login and producer verification. A separate disposable bootstrap test exercised retry after partial initialization. These Docker Desktop tests used synthetic registry mapping and Linux-utility shims. No hosted release, GitHub Actions execution, native AMD64 host, Docker Desktop manual setup, physical-device or real push-delivery test is implied.

The pinned Gitleaks scans of repository history and a tracked-and-unignored candidate file export returned no findings. `bun audit --audit-level=high` reported no vulnerabilities in the runtime track. Image and dependency scans describe their execution time only.

## Bun migration verification

Bun migrated the pnpm lockfile, and Bun 1.4.5 installs the committed lockfile with `bun install --frozen-lockfile`; Node 24 remains the application runtime. The migration retained all package versions still present in the lockfile; Bun pruned 27 entries when refreshing its migrated lockfile. `bun run check` passed formatting, lint, type checking, boundaries, and 30 unit/contract tests. The isolated PostgreSQL integration suite passed 10 tests. `bun audit --audit-level=high` reported no vulnerabilities across 486 packages. Native migration and synthetic seed commands passed.

The ARM64 and emulated AMD64 containers built successfully with `bun run build`, and the ARM64 packaged runtime contained 102 traced dependency records and third-party notices. The browser suite against that image passed 11 tests in Chromium and WebKit, with one intentional duplicate screenshot skip. A host `bun run build` failed because Turbopack could not bind a port (operation not permitted); invoking Next directly under Node failed the same way. A simple Node port bind succeeded, so the precise host restriction remains unresolved. The container build is not evidence that the native host build passed.

The fresh local images were scanned for high and critical findings; both scans passed with none reported. These digests are local artifacts, not published release references.

| Bun-built local image                             | Local manifest digest                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `memora:bun-verify` (ARM64)                       | `sha256:bbf05efca492e15a91b9f1e65533bafcc3d594fca82d8e3bf7ca81b8515b40f9` |
| `memora:bun-verify-amd64` (AMD64, emulated build) | `sha256:26e959d23a8e7fa7872c43fff29e8fdb310397a1ac06c991a9181b5711e32c50` |

The checks and artifact digests below describe the **earlier pnpm-based build** unless stated otherwise; they have not all been repeated after the migration.

## Implementation and architecture

The modular Next.js application provides multiple persistent surfaces, an authenticated publication API, revision-based synchronization, IndexedDB presentation caching, SSE, an installable application shell, and opt-in VAPID Web Push. Discovery and OpenAPI use the actual catalog and publication constraints. The 22-component catalog includes accessible chart renderers and local form controls. Five synthetic producer documents demonstrate domain independence.

PostgreSQL stores complete current snapshots and audit events. Mutations use transactions, ownership checks, optimistic revisions, and body-bound idempotency. Deleted IDs stay permanently reserved. Component graphs, resolved bindings, model paths and expanded render cost are bounded before storage/rendering. Core and application rules have no framework or database dependencies.

The application uses the official **A2UI 1.0 JSON Schemas** and a bounded host adapter. It does not ship the official React/Web Core runtime 0.16.1: its required Zod dependency has a high advisory, and a tested major override broke nested rendering. The decision, supported profile, upstream licenses and checksums are documented in [A2UI compatibility](a2ui.md).

## Actual versions

| Technology                      | Verified version               |
| ------------------------------- | ------------------------------ |
| Node, local / production images | 24.11.1 / 24.22.3              |
| Bun / previous pnpm             | 1.4.5 / 11.25.0                |
| Next.js                         | 16.4.6                         |
| React / React DOM               | 19.3.1                         |
| TypeScript                      | 5.9.3, strict mode             |
| Tailwind CSS                    | 4.3.5                          |
| PostgreSQL / pg                 | 19.0 / 8.23.1                  |
| Ajv                             | 8.20.0, precompiled validators |
| Dexie                           | 4.4.7                          |
| Recharts                        | 3.11.1                         |
| web-push                        | 4.0.0                          |
| Vitest                          | 5.1.2                          |
| Playwright                      | 1.65.1                         |
| OpenAPI parser                  | 13.1.0                         |
| Docker Engine / Compose         | 29.0.1 / 2.40.3                |
| Production base OS              | Alpine 3.24.4                  |
| Trivy / Gitleaks                | 0.76.2 / 8.30.1                |

These are the pinned, tested combination, not a claim that every dependency uses its newest available major version.

## Earlier pnpm checks

| Check                               | Result                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`    | Passed without lockfile changes.                                                      |
| Formatting and lint                 | Passed.                                                                               |
| `pnpm typecheck`                    | Passed, including with `.next` temporarily absent.                                    |
| `pnpm boundaries`                   | Passed.                                                                               |
| `pnpm test`                         | **30 passed**, 9 unit/contract files.                                                 |
| `pnpm test:integration`             | **10 passed**, 3 files, isolated PostgreSQL.                                          |
| `pnpm build`                        | Passed; standalone static assets, CLI bundles, versioned worker and notices packaged. |
| `pnpm test:e2e`                     | **11 passed** across Chromium/WebKit; 1 intentional duplicate-screenshot skip.        |
| Validator regeneration              | Byte-identical output.                                                                |
| Upstream schema checksums           | Both matched `SHA256SUMS`.                                                            |
| Full OpenAPI validation             | Passed, external resolution disabled.                                                 |
| Native migration/seed quick start   | Passed.                                                                               |
| Production Compose and shell syntax | Passed.                                                                               |

Tests cover lifecycle, data-only updates, restoration, catalog compatibility, hostile payload rejection, bound values, expanded render budgets, producer isolation, revoked credentials, CSRF, concurrent CAS, idempotency conflicts, commit-ordered SSE events, future-cursor recovery after a database restore, and stream limits.

Browser tests cover publication/rendering, search/tags/pins, themes, delete confirmation, live updates, offline reload/reconnection, immediate trusted-cache presentation during delayed authentication, session expiry, and cross-tab sign-out during an in-flight response. The service worker has an interrupted-upgrade regression. Actual desktop/mobile screenshots are in [screenshots](screenshots/workspace-desktop.png). WebKit automation is not a physical iPhone test.

## Earlier containers and recovery

Both `linux/arm64` and `linux/amd64` images built successfully. The AMD64 Node runtime also started under Docker's platform emulator. Full container/database operational testing used native ARM64.

| Local artifact          | Local manifest digest                                                     |
| ----------------------- | ------------------------------------------------------------------------- |
| `memora:verify` (ARM64) | `sha256:f578316c2b25761c189db996dce7e38eeaf9f27e737300d8fba0c9029b4f3ba9` |
| `memora:verify-amd64`   | `sha256:9c4b8d2fe4657405b4a2f3bcb56d84cad2616d8520400ac8528e64ab16bcd27d` |

These are local Docker artifacts, not published GHCR references. The release workflow builds/scans its own exact digests before final-tag promotion.

The production Compose stack reached healthy state with a restricted application database role. The app ran as UID/GID **10001**, with a read-only filesystem, dropped capabilities, private database network and loopback-only port. Packaged migrations and credential CLI ran successfully. The runnable producer example exercised publication, data updates, structure updates, deliberate conflict, notification request, and deletion without any AI service. The notification request did not prove external delivery.

A separately retained synthetic surface preserved its full snapshot, revision, producer and data across restart and replacement with the scanned image. Production HTML used a nonce CSP without script `unsafe-eval`. The actual backup helper produced a dump; the actual restore helper restored it into a separate empty local Compose database. The recovered snapshot was deeply equal to its pre-backup state. Existing development and verification databases were not erased.

## Earlier security scans

- `pnpm audit`: **0 advisories** at all reported severities in the resolved lockfile.
- Exact ARM64 and AMD64 image scans: **0 high and 0 critical findings**. This does not assert that no lower-severity findings exist.
- The initial image had six high advisories in unused global npm packages. The final runtime removes unnecessary package managers; fresh rebuilt-image scans passed without advisory suppression.
- Gitleaks scanned both the final public-source export and committed Git history with redaction enabled and found no leaks. The locally verified positional repository syntax is also used in CI. Private plans/specifications, environments, backups, package stores and working reports are excluded from Git.
- The standalone output retains dependency notices and an inventory. Native libvips terms are identified in [third-party notices](../THIRD_PARTY_NOTICES.md). Memora's own license remains an owner decision.

Scans are point-in-time evidence, not a vulnerability-free guarantee. CI definitions include dependency auditing, Gitleaks, CodeQL and image scans; their hosted executions have not been performed locally.

## Start and deploy

The [README](../README.md) describes local development and the intended release installation. [Operations](operations.md) covers managed deployment, manual Compose, backups and recovery, including current verification limitations. Release URLs are examples until an owner authorizes publication. No VPS was accessed or modified during this verification.

## Remaining verification and owner decisions

- No physical iPhone/iPad or Android device, Home Screen installation, real Web Push delivery or a hosted HTTPS endpoint was tested. Use the [iOS checklist](ios-acceptance.md).
- GitHub Actions, CodeQL upload, GHCR publication, hosted SBOM/provenance and branch protection require an authorized destination repository. No remote/public repository was created and no push occurred.
- The owner must choose Memora's license and authorize eventual publication or VPS deployment. Third-party notices do not license Memora itself.
- Templates, functions, arbitrary actions/code/styles/resources and incomplete surfaces persisted across separate publications are intentionally excluded. Inputs hold local state; workflow execution is out of scope.
- Device caches are readable by the browser-profile owner and subject to eviction. Offline caches cannot establish server revocation. Push is best effort, and stream caps assume a single application container.

The channel-first UI and the 0.0.2 candidate were checked locally with 41 unit and contract tests, 11 PostgreSQL integration tests, and 14 Chromium/WebKit E2E tests (two intentionally single-browser checks were skipped in WebKit). The mobile light and dark views were inspected with synthetic content. All 75 deployment fixture tests passed on Linux, and a disposable Compose smoke test exercised migrations, readiness, a database dump and isolated restore. The production build passed in Docker; the host Turbopack build could not bind a local port in the sandbox. The dependency audit found no vulnerabilities after updating cross-spawn. These checks do not establish hosted release publication, real push delivery or physical-device behavior.

The 0.0.2 release workflow stopped when its staging image scan found HIGH vulnerabilities in Alpine BusyBox and OpenSSL. For the 0.0.3 candidate, runtime packages were upgraded during image construction. Local AMD64 and ARM64 images passed Trivy's HIGH/CRITICAL scan, and the ARM64 image passed the disposable Compose migration, startup, dump and restore smoke test. These local scans do not replace scanning the exact published staging digests.

For the 0.0.4 candidate, the optional Playwright workflow contract was checked with the deployment fixture suite (79 tests passed on Linux); unit and contract tests (41), isolated PostgreSQL integration tests (11), production Docker build, Compose recovery smoke, workflow lint, and a local ARM64 image vulnerability scan passed. Browser E2E tests were not run for this change at the owner's request. CI reports this omission unless `run_playwright` is enabled. The local image scan does not replace release scans of the exact staged digests.

Deployment test fixtures were also checked with temporary paths containing spaces, quotes and shell metacharacters. The Linux deployment suite passed all 80 tests after replacing path interpolation in generated mock scripts. The updated Bash invocations use fixed repository-relative source paths; hosted CodeQL determines whether the previously reported alerts are resolved after merge.
