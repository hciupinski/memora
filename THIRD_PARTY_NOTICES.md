# Third-party notices

Memora's project license has not been selected by the owner. This does not change third-party licenses.

- Official A2UI 1.0 protocol schemas are redistributed unmodified from `@a2ui/web_core` 0.16.1, Copyright 2026 Google LLC, under Apache License 2.0. The full license, source information, and checksums are in [src/a2ui/schemas](src/a2ui/schemas/README.md). Memora's catalog and adapter are separate host implementations.
- The Button and Card primitives adapt the shadcn/ui design under its MIT license. The upstream notice is retained at [src/components/ui/LICENSE](src/components/ui/LICENSE). Other catalog renderers use accessible host HTML and Recharts.
- The build restores original LICENSE, NOTICE, COPYING and related documents for the exact dependencies in Next's standalone trace. The image includes an inventory at `/app/third-party/dependencies.json` and the project notices under `/app/third-party`. Inspect that traced dependency inventory and the release SBOM for the packaged dependencies.
- Next's native image dependency includes prebuilt libvips under LGPL-3.0-or-later. Its package README and native version manifest are retained. The upstream source and build scripts are available from [sharp-libvips](https://github.com/lovell/sharp-libvips); see [sharp's installation documentation](https://sharp.pixelplumbing.com/install/) for building against an alternative libvips. Preserve applicable native-library notices and source/relinking obligations when redistributing binaries; selecting Memora's license does not change those terms.
- The Memora icon was created for this project with the built-in image-generation tool. It is stored locally; no external image host is required. It is a brand asset, not a screenshot of implemented functionality.
