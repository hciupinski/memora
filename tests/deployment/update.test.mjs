import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';

function run(script, env = {}) {
  return spawnSync('bash', ['-c', `source deploy/lib/release.sh\n${script}`], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('stable version comparison handles large components numerically', () => {
  assert.equal(run('version_compare v1.10.0 v1.9.99').stdout.trim(), '1');
  assert.equal(run('version_compare v123456789012345678901.0.0 v9.0.0').stdout.trim(), '1');
  assert.equal(run('version_compare v1.0.0 v1.0.0').stdout.trim(), '0');
  assert.equal(run('version_compare v01.0.0 v1.0.0').status, 1);
});

test('release target must be newer and meet its minimum upgrade policy', () => {
  assert.equal(run('check_upgrade_policy v1.2.0 v1.3.0 v1.1.0').status, 0);
  assert.notEqual(run('check_upgrade_policy v1.2.0 v1.1.0 null').status, 0);
  assert.notEqual(run('check_upgrade_policy v1.2.0 v1.3.0 v1.2.1').status, 0);
});

test('candidate manifests reject wrong repository, digest and unsupported migrations', () => {
  const manifest = {
    schemaVersion: 1,
    version: 'v1.3.0',
    channel: 'stable',
    commit: 'a'.repeat(40),
    repository: 'Example/Memora',
    image: `ghcr.io/example/memora@sha256:${'b'.repeat(64)}`,
    architectures: ['amd64', 'arm64'],
    bundle: { name: 'memora-deploy.tar.gz', version: 1, sha256: 'c'.repeat(64) },
    minimumUpgradeVersion: null,
    database: { postgresMajor: 19, migrations: ['001_initial.sql'], rollbackCompatibleFrom: [] },
  };
  const { mkdtempSync, writeFileSync, rmSync } = requireNodeFs();
  const dir = mkdtempSync('/tmp/memora-update-test-');
  try {
    const path = `${dir}/manifest.json`;
    const check = (obj) => {
      writeFileSync(path, JSON.stringify(obj));
      return run('validate_release_manifest "$FILE" v1.3.0 Example/Memora', { FILE: path }).status;
    };
    assert.equal(check(manifest), 0);
    assert.notEqual(check({ ...manifest, repository: 'Other/Repo' }), 0);
    assert.notEqual(
      check({ ...manifest, image: `ghcr.io/other/repo@sha256:${'b'.repeat(64)}` }),
      0,
    );
    assert.notEqual(
      check({ ...manifest, database: { ...manifest.database, postgresMajor: 18 } }),
      0,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function requireNodeFs() {
  return fs;
}

test('bundle verification rejects tampering and unlisted members before extraction', async () => {
  const { createArchive } = await import('../../scripts/release/archive.mjs');
  const { bundleFiles } = await import('../../scripts/release/assets.mjs');
  const { createHash } = await import('node:crypto');
  const dir = fs.mkdtempSync('/tmp/memora-bundle-test-');
  try {
    const entries = bundleFiles.map((name) => ({ name, bytes: Buffer.from('safe'), mode: 0o644 }));
    const archive = createArchive(entries);
    fs.writeFileSync(`${dir}/bundle.tgz`, archive);
    const digest = createHash('sha256').update(archive).digest('hex');
    assert.equal(
      run('verify_bundle "$ARCHIVE" "$DIGEST" "$DEST"', {
        ARCHIVE: `${dir}/bundle.tgz`,
        DIGEST: digest,
        DEST: `${dir}/good`,
      }).status,
      0,
    );
    assert.notEqual(
      run('verify_bundle "$ARCHIVE" "$DIGEST" "$DEST"', {
        ARCHIVE: `${dir}/bundle.tgz`,
        DIGEST: '0'.repeat(64),
        DEST: `${dir}/bad`,
      }).status,
      0,
    );
    const hostile = createArchive([
      ...entries,
      { name: 'unexpected', bytes: Buffer.from('bad'), mode: 0o644 },
    ]);
    fs.writeFileSync(`${dir}/bundle.tgz`, hostile);
    const hostileDigest = createHash('sha256').update(hostile).digest('hex');
    assert.notEqual(
      run('verify_bundle "$ARCHIVE" "$DIGEST" "$DEST"', {
        ARCHIVE: `${dir}/bundle.tgz`,
        DIGEST: hostileDigest,
        DEST: `${dir}/bad2`,
      }).status,
      0,
    );
    assert.equal(fs.existsSync(`${dir}/bad2`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback refuses changed migration ledgers before stopping the application', () => {
  const dir = fs.mkdtempSync('/tmp/memora-rollback-test-');
  try {
    fs.mkdirSync(`${dir}/state`, { recursive: true });
    fs.mkdirSync(`${dir}/releases/v1.1.0`, { recursive: true });
    fs.mkdirSync(`${dir}/releases/v1.2.0`, { recursive: true });
    fs.writeFileSync(
      `${dir}/state/deployment.json`,
      JSON.stringify({
        current: { version: 'v1.2.0', image: 'new' },
        previous: { version: 'v1.1.0', image: 'old' },
      }),
    );
    fs.writeFileSync(
      `${dir}/releases/v1.1.0/release-manifest.json`,
      JSON.stringify({ database: { migrations: ['001_initial.sql'] } }),
    );
    fs.writeFileSync(
      `${dir}/releases/v1.2.0/release-manifest.json`,
      JSON.stringify({
        database: {
          migrations: ['001_initial.sql', '002_next.sql'],
          rollbackCompatibleFrom: ['v1.1.0'],
        },
      }),
    );
    const result = run(
      'ROOT="$DIR"; current=v1.2.0; image=new; require_safe(){ :; }; compose(){ echo "$*" >> "$DIR/calls"; }; die(){ echo "$*" >&2; exit 1; }; rollback',
      { DIR: dir },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ledger/i);
    assert.equal(fs.existsSync(`${dir}/calls`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('update pulls and backs up before migration, retaining journal on failure', async () => {
  const { createArchive } = await import('../../scripts/release/archive.mjs');
  const { bundleFiles } = await import('../../scripts/release/assets.mjs');
  const { createHash } = await import('node:crypto');
  for (const fail of ['pull', 'backup', 'migration', 'health', 'none']) {
    const dir = fs.mkdtempSync('/tmp/memora-update-flow-');
    try {
      fs.mkdirSync(`${dir}/state`, { recursive: true });
      fs.mkdirSync(`${dir}/releases/v1.0.0`, { recursive: true });
      fs.mkdirSync(`${dir}/assets`);
      fs.mkdirSync(`${dir}/backups/checkpoint`, { recursive: true });
      fs.writeFileSync(
        `${dir}/releases/v1.0.0/release-manifest.json`,
        JSON.stringify({
          repository: 'Example/Memora',
          database: { migrations: ['001_initial.sql'] },
        }),
      );
      const oldImage = `ghcr.io/example/memora@sha256:${'a'.repeat(64)}`;
      const image = `ghcr.io/example/memora@sha256:${'b'.repeat(64)}`;
      fs.writeFileSync(
        `${dir}/state/deployment.json`,
        JSON.stringify({ current: { version: 'v1.0.0', image }, previous: null }),
      );
      const archive = createArchive(
        bundleFiles.map((name) => ({ name, bytes: Buffer.from('safe'), mode: 0o644 })),
      );
      fs.writeFileSync(`${dir}/assets/memora-deploy.tar.gz`, archive);
      const manifest = {
        schemaVersion: 1,
        version: 'v1.1.0',
        channel: 'stable',
        commit: 'a'.repeat(40),
        repository: 'Example/Memora',
        image,
        architectures: ['amd64', 'arm64'],
        bundle: {
          name: 'memora-deploy.tar.gz',
          version: 1,
          sha256: createHash('sha256').update(archive).digest('hex'),
        },
        minimumUpgradeVersion: null,
        database: {
          postgresMajor: 19,
          migrations: ['001_initial.sql'],
          rollbackCompatibleFrom: [],
        },
      };
      fs.writeFileSync(`${dir}/assets/release-manifest.json`, JSON.stringify(manifest));
      const script = `source deploy/lib/common.sh
ROOT="$DIR"; current=v1.0.0; image="$OLD_IMAGE"; project=testing
lock(){ :; }
release_repository(){ echo Example/Memora; }
valid_update_checkpoint(){ :; }
docker(){ echo pull >> "$DIR/calls"; [[ $FAIL != pull ]]; }
compose(){ echo "$*" >> "$DIR/calls"; if [[ $* == *pg_database_size* ]]; then echo 1024; return; fi; if [[ $FAIL == migration && $current == v1.1.0 && $* == *'db-migrate.mjs' ]]; then return 1; fi; if [[ $FAIL == health && $* == 'up -d --wait app' ]]; then return 1; fi; }
backup(){ echo backup >> "$DIR/calls"; [[ $FAIL != backup ]] || return 1; echo "$DIR/backups/checkpoint"; }
update_command v1.1.0 --assets-dir "$DIR/assets"`;
      const result = run(script, { DIR: dir, FAIL: fail, OLD_IMAGE: oldImage });
      const calls = fs.readFileSync(`${dir}/calls`, 'utf8');
      if (fail === 'none') {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
          JSON.parse(fs.readFileSync(`${dir}/state/deployment.json`)).current.version,
          'v1.1.0',
        );
        assert.equal(fs.existsSync(`${dir}/state/pending.json`), false);
      } else {
        assert.notEqual(result.status, 0, fail);
        if (fail === 'pull') {
          assert.doesNotMatch(calls, /stop app/);
          assert.equal(fs.existsSync(`${dir}/state/pending.json`), false);
        } else {
          assert.equal(
            JSON.parse(fs.readFileSync(`${dir}/state/deployment.json`)).current.version,
            'v1.0.0',
          );
          assert.equal(fs.existsSync(`${dir}/state/pending.json`), true);
        }
        if (fail === 'backup') assert.doesNotMatch(calls, /db-migrate\.mjs\n/);
      }
      assert.match(calls, /^pull\n/);
      assert.equal(
        fs.readdirSync(`${dir}/state`).some((name) => name.startsWith('.release.')),
        false,
        fail,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('committed interrupted update checks ledger and readiness before clearing its journal', () => {
  const dir = fs.mkdtempSync('/tmp/memora-update-committed-');
  try {
    fs.mkdirSync(`${dir}/state`, { recursive: true });
    fs.mkdirSync(`${dir}/releases/v1.1.0`, { recursive: true });
    fs.writeFileSync(
      `${dir}/releases/v1.1.0/release-manifest.json`,
      JSON.stringify({ repository: 'Example/Memora' }),
    );
    const image = `ghcr.io/example/memora@sha256:${'b'.repeat(64)}`;
    fs.writeFileSync(
      `${dir}/state/pending.json`,
      JSON.stringify({
        operation: 'update',
        target: 'v1.1.0',
        image,
        phase: 'ready',
        checkpoint: 'fake',
      }),
    );
    const result = run(
      'source deploy/lib/common.sh; ROOT="$DIR"; current=v1.1.0; image="$IMAGE"; lock(){ :; }; release_repository(){ echo Example/Memora; }; valid_update_checkpoint(){ :; }; compose(){ echo "$*" >> "$DIR/calls"; }; update_command v1.1.0',
      { DIR: dir, IMAGE: image },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(fs.readFileSync(`${dir}/calls`, 'utf8'), /db-migrate\.mjs --check/);
    assert.match(fs.readFileSync(`${dir}/calls`, 'utf8'), /up -d --wait app/);
    assert.equal(fs.existsSync(`${dir}/state/pending.json`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollback resumes an already committed ready journal without changing state again', () => {
  const dir = fs.mkdtempSync('/tmp/memora-rollback-committed-');
  try {
    fs.mkdirSync(`${dir}/state`, { recursive: true });
    const image = `ghcr.io/example/memora@sha256:${'a'.repeat(64)}`;
    const state = {
      current: { version: 'v1.0.0', image },
      previous: { version: 'v1.1.0', image: `ghcr.io/example/memora@sha256:${'b'.repeat(64)}` },
    };
    fs.writeFileSync(`${dir}/state/deployment.json`, JSON.stringify(state));
    fs.writeFileSync(
      `${dir}/state/pending.json`,
      JSON.stringify({ operation: 'rollback', target: 'v1.0.0', image, phase: 'ready' }),
    );
    const result = run(
      'source deploy/lib/common.sh; ROOT="$DIR"; current=v1.0.0; image="$IMAGE"; compose(){ echo "$*" >> "$DIR/calls"; }; rollback',
      { DIR: dir, IMAGE: image },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${dir}/state/deployment.json`)), state);
    assert.match(fs.readFileSync(`${dir}/calls`, 'utf8'), /db-migrate\.mjs --check/);
    assert.equal(fs.existsSync(`${dir}/state/pending.json`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('release discovery selects highest stable version with required assets', () => {
  const dir = fs.mkdtempSync('/tmp/memora-discovery-');
  try {
    const make = (tag, extra = {}) => ({
      tag_name: tag,
      draft: false,
      prerelease: false,
      assets: [{ name: 'release-manifest.json' }, { name: 'memora-deploy.tar.gz' }],
      ...extra,
    });
    fs.writeFileSync(
      `${dir}/api.json`,
      JSON.stringify([
        make('v1.9.0'),
        make('v1.10.0'),
        make('v5.0.0', { draft: true }),
        make('v8.0.0', { assets: [] }),
        make('v1.11.0-rc.1', { prerelease: true }),
      ]),
    );
    const script =
      'curl(){ local prev= arg; for arg in "$@"; do if [[ $prev == -o ]]; then cp "$DIR/api.json" "$arg"; return; fi; prev=$arg; done; return 1; }; discover_release Example/Memora v1.0.0 "$DIR/out.json"';
    const result = run(script, { DIR: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'v1.10.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('failed committed recovery stops the candidate and keeps its journal', () => {
  for (const operation of ['update', 'rollback'])
    for (const fail of ['ledger', 'health']) {
      const dir = fs.mkdtempSync('/tmp/memora-rehealth-');
      try {
        fs.mkdirSync(`${dir}/state`, { recursive: true });
        fs.mkdirSync(`${dir}/releases/v1.1.0`, { recursive: true });
        fs.writeFileSync(
          `${dir}/releases/v1.1.0/release-manifest.json`,
          JSON.stringify({ repository: 'Example/Memora' }),
        );
        const image = `ghcr.io/example/memora@sha256:${'b'.repeat(64)}`;
        fs.writeFileSync(
          `${dir}/state/pending.json`,
          JSON.stringify({
            operation,
            target: 'v1.1.0',
            image,
            phase: 'ready',
            checkpoint: 'fake',
          }),
        );
        const script = `source deploy/lib/common.sh; ROOT="$DIR"; current=v1.1.0; image="$IMAGE"; lock(){ :; }; release_repository(){ echo Example/Memora; }; valid_update_checkpoint(){ :; }; compose(){ echo "$*" >> "$DIR/calls"; if [[ $FAIL == ledger && $* == *'--check' ]]; then return 1; fi; if [[ $FAIL == health && $* == 'up -d --wait app' ]]; then return 1; fi; }; ${operation === 'update' ? 'update_command v1.1.0' : 'rollback'}`;
        const result = run(script, { DIR: dir, IMAGE: image, FAIL: fail });
        assert.notEqual(result.status, 0);
        assert.match(fs.readFileSync(`${dir}/calls`, 'utf8'), /stop app/);
        assert.equal(fs.existsSync(`${dir}/state/pending.json`), true);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
});

test('bundle verification rejects excessive gzip expansion before extracting', async () => {
  const { createArchive } = await import('../../scripts/release/archive.mjs');
  const { bundleFiles } = await import('../../scripts/release/assets.mjs');
  const { createHash } = await import('node:crypto');
  const dir = fs.mkdtempSync('/tmp/memora-expansion-');
  try {
    const archive = createArchive(
      bundleFiles.map((name, i) => ({
        name,
        bytes: i === 0 ? Buffer.alloc(22 * 1024 * 1024) : Buffer.from('x'),
        mode: 0o644,
      })),
    );
    fs.writeFileSync(`${dir}/bomb.tgz`, archive);
    const digest = createHash('sha256').update(archive).digest('hex');
    const result = run('verify_bundle "$ARCHIVE" "$DIGEST" "$DEST"', {
      ARCHIVE: `${dir}/bomb.tgz`,
      DIGEST: digest,
      DEST: `${dir}/out`,
    });
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(`${dir}/out`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('candidate migration inventory must extend the installed ordered history', () => {
  const dir = fs.mkdtempSync('/tmp/memora-history-');
  try {
    const prior = `${dir}/prior.json`,
      candidate = `${dir}/candidate.json`;
    fs.writeFileSync(
      prior,
      JSON.stringify({ database: { migrations: ['001_first.sql', '002_second.sql'] } }),
    );
    const check = (migrations) => {
      fs.writeFileSync(candidate, JSON.stringify({ database: { migrations } }));
      return run('inventory_extends "$PRIOR" "$CANDIDATE"', { PRIOR: prior, CANDIDATE: candidate })
        .status;
    };
    assert.equal(check(['001_first.sql', '002_second.sql', '003_new.sql']), 0);
    assert.notEqual(check(['002_second.sql', '003_new.sql']), 0);
    assert.notEqual(check(['001_first.sql']), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('update preflight checks space, prior ledger and candidate Compose before mutation', () => {
  for (const fail of ['space', 'large_db', 'ledger', 'config', 'history', 'none']) {
    const dir = fs.mkdtempSync('/tmp/memora-preflight-');
    try {
      fs.writeFileSync(
        `${dir}/old.json`,
        JSON.stringify({ database: { migrations: ['001_first.sql'] } }),
      );
      fs.writeFileSync(
        `${dir}/new.json`,
        JSON.stringify({
          database: { migrations: fail === 'history' ? ['002_other.sql'] : ['001_first.sql'] },
        }),
      );
      const script = `ROOT="$DIR"; current=v1.0.0; image=old; df(){ if [[ $FAIL == space ]]; then printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nx 100 99 1 99%% /\n'; else printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nx 9000000 1 8999999 1%% /\n'; fi; }; compose(){ echo "$current $*" >> "$DIR/calls"; if [[ $* == *pg_database_size* ]]; then if [[ $FAIL == large_db ]]; then echo 99999999999; else echo 1024; fi; return; fi; if [[ $FAIL == ledger && $* == *--check ]]; then return 1; fi; if [[ $FAIL == config && $* == 'config --quiet' ]]; then return 1; fi; }; preflight_update "$DIR/old.json" "$DIR/new.json" v1.1.0 new`;
      const result = run(script, { DIR: dir, FAIL: fail });
      assert.equal(result.status, fail === 'none' ? 0 : 1, fail);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('rollback state swap retains the previous release checkpoint', () => {
  const dir = fs.mkdtempSync('/tmp/memora-swap-');
  try {
    const file = `${dir}/state.json`;
    fs.writeFileSync(
      file,
      JSON.stringify({
        current: { version: 'v1.1.0', image: 'new' },
        previous: { version: 'v1.0.0', image: 'old', checkpoint: '/private/checkpoint' },
      }),
    );
    const result = run('swap_rollback_state "$FILE"', { FILE: file });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).current.checkpoint, '/private/checkpoint');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pending updates can reuse a locally present immutable image after pull failure', () => {
  const script =
    'docker(){ [[ $1 == image && $2 == inspect ]]; }; ensure_release_image ghcr.io/example/memora@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa "$PENDING"';
  assert.equal(run(script, { PENDING: 'yes' }).status, 0);
  assert.notEqual(run(script, { PENDING: 'no' }).status, 0);
});

test('installed release identity must match the locked deployment state', () => {
  const dir = fs.mkdtempSync('/tmp/memora-identity-');
  try {
    fs.mkdirSync(`${dir}/releases/v1.0.0`, { recursive: true });
    const image = `ghcr.io/example/memora@sha256:${'a'.repeat(64)}`;
    const manifest = {
      schemaVersion: 1,
      version: 'v1.0.0',
      channel: 'stable',
      commit: 'a'.repeat(40),
      repository: 'Example/Memora',
      image,
      architectures: ['amd64', 'arm64'],
      bundle: { name: 'memora-deploy.tar.gz', version: 1, sha256: 'b'.repeat(64) },
      minimumUpgradeVersion: null,
      database: { postgresMajor: 19, migrations: ['001_initial.sql'], rollbackCompatibleFrom: [] },
    };
    const path = `${dir}/releases/v1.0.0/release-manifest.json`;
    fs.writeFileSync(path, JSON.stringify(manifest));
    const script = 'ROOT="$DIR"; current=v1.0.0; image="$IMAGE"; release_repository';
    assert.equal(run(script, { DIR: dir, IMAGE: image }).status, 0);
    assert.notEqual(run(script, { DIR: dir, IMAGE: image.replaceAll('a', 'c') }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verified bundle keeps PostgreSQL initializer readable with a restrictive umask', async () => {
  const { createArchive } = await import('../../scripts/release/archive.mjs');
  const { bundleFiles } = await import('../../scripts/release/assets.mjs');
  const { createHash } = await import('node:crypto');
  const dir = fs.mkdtempSync('/tmp/memora-init-mode-');
  try {
    const archive = createArchive(
      bundleFiles.map((name) => ({ name, bytes: Buffer.from('safe'), mode: 0o755 })),
    );
    fs.writeFileSync(`${dir}/bundle.tgz`, archive);
    const digest = createHash('sha256').update(archive).digest('hex');
    const result = run('umask 077; verify_bundle "$ARCHIVE" "$DIGEST" "$DEST"', {
      ARCHIVE: `${dir}/bundle.tgz`,
      DIGEST: digest,
      DEST: `${dir}/out`,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.statSync(`${dir}/out/init-db.sh`).mode & 0o777, 0o755);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('committed update refuses missing checkpoint before starting candidate', () => {
  const dir = fs.mkdtempSync('/tmp/memora-no-checkpoint-');
  try {
    fs.mkdirSync(`${dir}/state`, { recursive: true });
    fs.writeFileSync(
      `${dir}/state/pending.json`,
      JSON.stringify({ operation: 'update', target: 'v1.1.0', image: 'image', phase: 'ready' }),
    );
    const script =
      'source deploy/lib/common.sh; ROOT="$DIR"; current=v1.1.0; image=image; release_repository(){ echo Example/Memora; }; compose(){ echo called >> "$DIR/calls"; }; update_command v1.1.0';
    const result = run(script, { DIR: dir });
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(`${dir}/calls`), false);
    assert.equal(fs.existsSync(`${dir}/state/pending.json`), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('update and rollback reject symlinked pending journal without starting a candidate', () => {
  for (const operation of ['update', 'rollback']) {
    const dir = fs.mkdtempSync('/tmp/memora-pending-link-');
    try {
      fs.mkdirSync(`${dir}/state`, { recursive: true });
      fs.writeFileSync(
        `${dir}/journal`,
        JSON.stringify({ operation, target: 'v1.1.0', image: 'image', phase: 'ready' }),
      );
      fs.symlinkSync(`${dir}/journal`, `${dir}/state/pending.json`);
      const script = `source deploy/lib/common.sh; ROOT="$DIR"; current=v1.1.0; image=image; release_repository(){ echo Example/Memora; }; compose(){ echo called >> "$DIR/calls"; }; ${operation === 'update' ? 'update_command v1.1.0' : 'rollback'}`;
      const result = run(script, { DIR: dir });
      assert.notEqual(result.status, 0);
      assert.equal(fs.existsSync(`${dir}/calls`), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('checkpoint integrity validation rejects changed or symlinked backup files', async () => {
  const { createHash } = await import('node:crypto');
  const dir = fs.mkdtempSync('/tmp/memora-checkpoint-');
  try {
    const checkpoint = `${dir}/backups/safe`;
    fs.mkdirSync(checkpoint, { recursive: true });
    const names = [
      'database.dump',
      '.env',
      'deployment.json',
      'release-manifest.json',
      'release.tar.gz',
    ];
    for (const name of names) fs.writeFileSync(`${checkpoint}/${name}`, `fixture ${name}\n`);
    const checksums = names
      .map(
        (name) =>
          `${createHash('sha256')
            .update(fs.readFileSync(`${checkpoint}/${name}`))
            .digest('hex')}  ${name}\n`,
      )
      .join('');
    fs.writeFileSync(`${checkpoint}/checksums.sha256`, checksums);
    const check = () =>
      run('ROOT="$DIR"; valid_update_checkpoint "$CHECKPOINT"', {
        DIR: dir,
        CHECKPOINT: checkpoint,
      }).status;
    assert.equal(check(), 0);
    fs.writeFileSync(`${checkpoint}/database.dump`, 'tampered');
    assert.notEqual(check(), 0);
    fs.rmSync(`${checkpoint}/database.dump`);
    fs.symlinkSync(`${checkpoint}/.env`, `${checkpoint}/database.dump`);
    assert.notEqual(check(), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
