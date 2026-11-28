# Producer examples

All data is synthetic. No AI service is needed. `surfaces.ts` defines the development/discovery examples, while `publication.json`, `data-update.json`, and `structure-update.json` provide small HTTP-ready payloads. Each uses the actual A2UI 1.0 protocol and Memora catalog.

For a single publication:

```sh
curl --fail-with-body http://127.0.0.1:3000/api/v1/surfaces \
  -H "Authorization: Bearer $MEMORA_TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: example-publication-001' \
  --data-binary @examples/publication.json
```

Set `MEMORA_TOKEN` to a producer credential with `read,publish,notify` scopes and run the full lifecycle:

```sh
MEMORA_URL=http://127.0.0.1:3000 node examples/run.mjs
```

The script creates a uniquely identified synthetic surface, updates only its data, demonstrates a stale revision conflict, fetches the current revision, updates the component structure, requests a privacy-preserving notification, and deletes the temporary surface. Notification delivery depends on configured VAPID keys, owner preferences, and an actual browser subscription. The script never prints the token.

Surface IDs remain reserved after deletion to prevent stale requests from targeting replacements. Use a new ID for a new surface. Repeated requests must use the same idempotency key only for the same logical operation and identical body. See the [API guide](../docs/api.md) for concurrency and retry rules.
