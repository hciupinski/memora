# Memora

![The Memora workspace](docs/screenshots/workspace-desktop.png)

Memora is a self-hosted workspace for persistent, generated interfaces. External producers publish A2UI documents through an authenticated API; you can revisit surfaces and update their data without rebuilding their layouts. No AI service or API key is required.

- Open channels from the home screen and organize surfaces with search, tags and pins; update or delete them when needed.
- Render a constrained catalog of components, including tables, charts and local form controls.
- Use the installable PWA, offline presentation cache, synchronization and optional Web Push. Notifications are delivered by the device; Memora does not store a notification inbox.
- Store authoritative data in PostgreSQL and manage access with owner sessions and scoped producer credentials.

## Install on a VPS

Installation uses versioned GitHub releases. These commands target [v0.0.1](https://github.com/hciupinski/memora/releases/tag/v0.0.1). A 64-bit AMD64 or ARM64 Linux host, Docker Engine 28+, Docker Compose v2 and the utilities listed in [operations](docs/operations.md) are required.

```sh
work=$(mktemp -d) && cd "$work" && curl -fL -o install.sh https://github.com/hciupinski/memora/releases/download/v0.0.1/install.sh &&
curl -fL -o checksums.sha256 https://github.com/hciupinski/memora/releases/download/v0.0.1/checksums.sha256 &&
grep -E '^[a-f0-9]{64}  install\.sh$' checksums.sha256 > install.sha256 && test "$(wc -l < install.sha256)" -eq 1 &&
sha256sum -c install.sha256 && bash install.sh --install-dir "$HOME/memora"
```

TLS and downloaded checksums provide integrity checks, not independent publisher authentication. For stronger verification with GitHub attestations, see [release verification](docs/releases.md).

The installer prompts for the owner password, defaults to `http://localhost:3000`, and does not publish PostgreSQL. For remote access, configure HTTPS and access controls; see [operations](docs/operations.md) for host binding, credentials, backups, updates and recovery. The installer does not configure DNS, a proxy, certificates or a firewall.

```sh
"$HOME/memora/bin/memora" status
"$HOME/memora/bin/memora" backup
"$HOME/memora/bin/memora" update --check
```

## Develop locally

Install Node 24, Bun 1.4.5, Docker and Docker Compose v2, then run:

```sh
bun install --frozen-lockfile
bun run setup:local
docker compose up -d postgres
bun run db:migrate
bun run db:seed
bun run dev
```

Open [localhost:3000](http://127.0.0.1:3000). Setup creates an ignored `.env` with the local-only password `memora-development-only`, without overwriting an existing environment. Seeded examples use synthetic data.

Type checking uses TypeScript 7 via `bun run typecheck`, including during production builds. TypeScript 7.0 does not provide the compiler API required by ESLint and Next.js, so those tools use the separately pinned TypeScript 6 compatibility package until they support the new API. Keep both packages in mind when reviewing dependency updates.

Create a producer credential with `bun run credentials create example-producer read,publish,notify`; the token is shown once. The [API guide](docs/api.md) and [examples](examples/README.md) show how to publish and update surfaces. See [CONTRIBUTING.md](CONTRIBUTING.md) for development and testing instructions.

Memora supports the official A2UI 1.0 wire format with a constrained catalog. It does not run arbitrary HTML, scripts, remote resources or backend actions from documents. See [A2UI compatibility](docs/a2ui.md), [security](SECURITY.md), and [verification](docs/verification.md) for details and limitations. Memora is intended as a single-owner workspace.

## License

No project license has been selected. Third-party material retains its original terms; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
