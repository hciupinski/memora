import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

test('Playwright runs only when explicitly requested in the reusable or manual CI workflow', () => {
  assert.match(
    ci,
    /workflow_call:\s*\n\s*inputs:\s*\n\s*run_playwright:\s*\n(?:\s*[^\n]+\n)*?\s*default:\s*false/,
  );
  assert.match(
    ci,
    /workflow_dispatch:\s*\n\s*inputs:\s*\n\s*run_playwright:\s*\n(?:\s*[^\n]+\n)*?\s*default:\s*false/,
  );
  for (const command of [
    'bun run playwright install --with-deps chromium webkit',
    'createdb -U memora memora_e2e',
    'bun run test:e2e',
  ]) {
    const line = ci.split('\n').findIndex((item) => item.includes(command));
    assert.notEqual(line, -1, `${command} is missing`);
    const prefix = ci
      .split('\n')
      .slice(Math.max(0, line - 5), line)
      .join('\n');
    assert.match(
      prefix,
      /if:\s*\$\{\{ inputs\.run_playwright == true \}\}/,
      `${command} must be opt-in`,
    );
  }
  assert.match(ci, /Playwright E2E tests were not run/);
});
