# Publication API

The base path is `/api/v1`. All discovery, validation, surface, event, and notification endpoints require authentication. Use a scoped machine token in `Authorization: Bearer …`. The owner UI uses a seven-day HttpOnly session cookie instead. Cookie-authenticated mutations must have an `Origin` exactly matching `APP_ORIGIN`. Machine tokens do not grant owner settings access.

Create machine credentials with `bun run credentials create my-producer read,publish,notify`. Choose only necessary scopes. Producers access their own surfaces; the owner accesses all surfaces. Revocation is immediate for requests and checked again by active event streams. Tokens are shown once and stored only as hashes. Never put them into example files, browser storage, or committed environments.

## Discover before generating

| Endpoint             | Purpose                                                                         |
| -------------------- | ------------------------------------------------------------------------------- |
| `GET /manifest`      | Protocol, capabilities, catalog IDs, profile restrictions, and resource limits. |
| `GET /catalogs`      | Available catalog IDs and versions.                                             |
| `GET /catalogs/{id}` | Component schemas, descriptions, defaults, accessibility notes, examples.       |
| `GET /schemas`       | Official message schemas and the trusted catalog.                               |
| `GET /examples`      | Synthetic valid publication envelopes.                                          |
| `GET /openapi`       | Machine-readable Memora HTTP contract.                                          |
| `POST /validate`     | Validate a proposed batch without storing it.                                   |

Catalog ID: `urn:memora:catalog:1.0.0`; wire protocol: `1.0`. Encode a catalog ID when putting it in a URL. The catalog is constrained; do not infer support for the entire A2UI specification from a protocol version alone.

## Publish

The Memora envelope carries metadata. A2UI messages retain their official structure.

Save this synthetic example as `surface.json`:

```json
{
  "id": "example-status",
  "name": "Example status",
  "description": "Synthetic demonstration",
  "tags": ["Examples"],
  "messages": [
    {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "example-status",
        "catalogId": "urn:memora:catalog:1.0.0",
        "components": [
          { "id": "root", "component": "Card", "children": ["status"] },
          { "id": "status", "component": "Text", "text": { "@path": "/status" } }
        ],
        "dataModel": { "status": "Ready" }
      }
    }
  ]
}
```

```sh
curl --fail-with-body -X POST http://127.0.0.1:3000/api/v1/surfaces \
  -H "Authorization: Bearer $MEMORA_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: example-publish-001' \
  --data-binary @surface.json
```

The response is `{ "surface": … }` with revision 1. An ID identifies one surface across producer sessions. Consult the manifest for identifier reuse policy. The inner `surfaceId` must match the publication ID. A publication must leave one complete valid graph rooted at `root`; incomplete streaming fragments can be batched in the same request but cannot be persisted as an incomplete surface.

## Update data independently

```sh
curl --fail-with-body -X POST http://127.0.0.1:3000/api/v1/surfaces/example-status/messages \
  -H "Authorization: Bearer $MEMORA_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: example-update-001' \
  --data '{"expectedRevision":1,"messages":[{"version":"1.0","updateDataModel":{"surfaceId":"example-status","path":"/status","value":"Updated"}}]}'
```

This advances the revision and retains the component structure. A stale `expectedRevision` returns 409. Fetch the current snapshot, decide whether the update still applies, then send a new operation with a new idempotency key. Do not blindly retry stale writes with a guessed revision.

Repeating a successful request with the same key and identical method, path and body returns its recorded result without applying it twice. Reusing a key with another body returns 409. Keys contain 8–128 printable non-space ASCII characters. Idempotency records are retained for 30 days; producers must not reuse keys after that window. Use unique keys per logical operation.

Structure updates use `updateComponents` with whole component definitions keyed by ID. The final graph and resolved data must still validate. Any invalid message rejects the entire batch; the prior snapshot stays intact. Deletion can use an A2UI `deleteSurface` message in a revision-checked batch or the HTTP deletion endpoint.

## Browse and organize

| Method and path           | Result                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /surfaces`           | `{surfaces: SurfaceSnapshot[]}` accessible to the principal.                                                         |
| `GET /surfaces/revisions` | Lightweight authoritative `{surfaces: [{id,revision}]}` for synchronization.                                         |
| `GET /surfaces/{id}`      | `{surface: SurfaceSnapshot}` latest complete state.                                                                  |
| `PATCH /surfaces/{id}`    | Owner metadata edit: `expectedRevision`, optional `name`, `description`, `tags`, `pinned`. Requires idempotency key. |
| `DELETE /surfaces/{id}`   | Delete with `If-Match: <revision>` and idempotency key.                                                              |

Snapshots contain metadata, protocol/catalog versions, components, data model, producer ID, revision, and creation/update timestamps. Metadata editing never changes the A2UI component tree. IDs remain permanently reserved after deletion; use a new ID for a new surface. Migration 002 backfills existing snapshots and retained event IDs; identifiers deleted before retained history cannot be reconstructed when upgrading an older installation.

## Live events

`GET /events` returns SSE, filtered to accessible surfaces. Each mutation event has `id`, `surfaceId`, `revision`, and `type` (`updated` or `deleted`). Event data is a notification to reconcile against PostgreSQL, not the authoritative document. On a new connection and reconnection, fetch the revision index and missing/changed snapshots. Treat duplicate and out-of-order notifications as hints, and reconcile deletions from the index. `Last-Event-ID` supports bounded retention replay. A `reconcile` event requests a full index check. New connections start at the committed event high-water mark; a cursor ahead of a restored database is clamped to that mark. Streams reconnect after five minutes and are limited to four per principal and 100 per application instance. These concurrency caps are in-process, appropriate to the documented single-container deployment. Reauthentication, server errors, or expired history require reconciliation rather than guessing freshness.

## Notifications

Owners configure preferences with `GET/PATCH /preferences`, discover VAPID configuration with `GET /push/config`, and register/remove this device using `POST/DELETE /push/subscriptions`. Registration must follow a user gesture in a supported secure-context browser. Producers with `notify` may `POST /notifications` with `{ "surfaceId": "…" }` for an accessible surface. Notification payloads deliberately reveal no surface content. Successful mutations can also trigger notifications when the owner has opted in. Delivery is best effort and is not part of the database transaction.

## Errors and limits

Errors use `{ "error": { "code": "…", "message": "…" } }`. Expect 400 for invalid messages, 401 for authentication, 403 for scope/Origin, 404 for inaccessible surfaces, 409 for revision/idempotency conflicts, 413 for oversized bodies, 415 for non-JSON bodies, 429 for rate/stream limits, and 503 for temporary availability failures where identified. Do not treat an unavailable server as an authoritative sign-out.

Request bodies are bounded to 256 KiB (smaller for authentication and subscriptions). Component count, graph depth, expanded render cost, text, arrays and message counts are bounded by the actual manifest. Body parsing, graph validation, final bound-property validation, and transactional persistence all run before accepting a revision. No producer-controlled URL is fetched during rendering.
