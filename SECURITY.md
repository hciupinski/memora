# Security

Memora is intended for one owner on a private HTTPS network. Tailscale connectivity does not authenticate requests: human sessions and scoped producer credentials remain required. No external analytics or AI provider is required.

## Reporting

Do not put credentials, private documents, or exploitable vulnerability details into public issues. If the repository is published with GitHub private vulnerability reporting enabled, use its Security → Report a vulnerability flow. Until a reporting channel is configured, contact the repository owner privately. No response-time commitment or independent security certification is claimed.

## Trust boundaries and controls

External A2UI input passes through bounded JSON parsing, authentication and scope checks, official envelope schemas, the fixed Memora catalog, binding validation, and graph/render budgets. Updates stage a candidate and commit one valid snapshot transactionally. Producers cannot read or mutate another producer's surfaces. Revisions and body-bound idempotency protect against stale writes and replays.

The renderer escapes text and accepts no executable HTML, arbitrary CSS, JavaScript, imports, network resources, templates, or RPC functions. Validators are generated ahead of time. Production scripts use a nonce CSP; inline styles remain allowed for reviewed UI and chart layout. Remote scripts, frames, and network resource loading are denied. Authentication cookies are HttpOnly, SameSite Strict, and Secure in production; cookie mutations require an exact configured Origin.

Owner passwords use salted scrypt hashes. Sessions and producer keys use random tokens stored as SHA-256 hashes. Sessions expire after seven days and can be revoked using the credential CLI. Owner password rotation also requires revoking existing sessions. Producer keys are scoped and revocable. Rate limits are shared through PostgreSQL. Database errors return generic messages without logging private payloads.

Push subscriptions are sensitive capabilities. Only known HTTPS browser push services are accepted; notification bodies contain no surface contents. Push is opt-in and depends on VAPID configuration. Browser vendors' push services necessarily receive delivery traffic when notifications are enabled.

## Operational limits

- IndexedDB contains unencrypted snapshots in the trusted browser profile. Device access, browser extensions, OS compromise, or developer tools may expose it. Offline access cannot check server revocation until a connection returns. Sign out on shared devices.
- A producer with publication permission can supply misleading content within the catalog. Protocol validation does not establish that its data is true.
- Database backups contain private surfaces and credential hashes. Restrict access, encrypt off-host copies, and test recovery.
- Keep HTTPS, Docker, Node, PostgreSQL, the host OS, and dependencies patched. Do not expose the application or database publicly. Do not use Tailscale Funnel.
- This MVP has a single human owner and no dedicated identity provider, MFA, billing, tenancy isolation, or external workflow execution.

CI audits the dependency lock and gates releases on high/critical image findings. Secret and static analysis workflows supplement application tests. A passing scan is evidence at a point in time, not a guarantee that the software is vulnerability-free. See [verification status](docs/verification.md) for checks actually executed.
