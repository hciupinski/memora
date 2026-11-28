# A2UI compatibility

Verified against the official current A2UI **1.0** specification and the published 0.16.1 packages on 2026-11-27. Sources: [official protocol](https://a2ui.org/specification/v1.0-a2ui/), [upstream project](https://github.com/a2ui-project/a2ui), and [Web Core package](https://www.npmjs.com/package/@a2ui/web_core).

## Production choice

The official React renderer and Web Core were evaluated using a custom component, `@path` updates, serialized restoration, deletion, and rejection tests. Their required `zod@3.25.76` dependency is affected by [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). The published patched Zod branch starts at 4.6.6. A forced Zod 4.6.7 override broke nested rendering even when a binderless leaf appeared to work. The official subscription hook also lacked a server snapshot for SSR in that probe.

Memora therefore redistributes the official JSON Schemas and supplies a bounded React host adapter. It does not ship the official React/Web Core packages, Zod 3, or a new wire protocol. The adaptation is isolated in `src/a2ui` and `src/components/surface-renderer.tsx`. A future SDK replacement must pass the same lifecycle, nested composition, bindings, persistence, and malicious-input tests before adoption.

## Supported subset

Use `version: "1.0"` and catalog `urn:memora:catalog:1.0.0`.

| Operation          | Behavior                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `createSurface`    | Creates a root component graph and JSON data model. Can be completed by additional messages in the same atomic publication. |
| `updateComponents` | Replaces complete definitions by component ID, retaining other definitions. The final graph must be reachable and valid.    |
| `updateDataModel`  | Replaces the root model or updates an absolute JSON Pointer. Null deletes an object key; root null clears the model.        |
| `deleteSurface`    | Deletes the persisted surface through the authorized publication route.                                                     |
| `@path`            | Resolves a bounded absolute pointer against the surface data model. Values must satisfy the property's resolved schema.     |

Components use the official flat adjacency list: `{ "id": "root", "component": "Column", "children": ["title"] }`. The root ID is `root`. Memora stores one complete latest snapshot, rather than requiring an unlimited message replay.

Memora excludes templates/dynamic child lists, relative bindings, function calls, macros, renderer/agent actions, extensions, per-component catalog changes, remote URLs, raw HTML and arbitrary styles. Arrays must stay dense; unsupported sparse writes and array deletions are rejected. Interactive inputs and buttons affect local presentation only. These restrictions are advertised through discovery.

The catalog is the contract source for schema validation and renderer capabilities. It includes component descriptions, examples, defaults and accessibility notes. `bun run generate:validators` produces checked-in standalone validators so browser validation needs no `eval` or runtime schema compilation. Upstream schemas are unmodified and retain their original source checksums and Apache license.
