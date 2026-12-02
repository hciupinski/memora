import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

test('Playwright runs only when explicitly requested in the reusable or manual CI workflow', () => {
  for (const [section, next] of [
    ['workflow_call', 'workflow_dispatch'],
    ['workflow_dispatch', 'push'],
  ]) {
    const begin = ci.indexOf(`  ${section}:\n`);
    const end = ci.indexOf(`  ${next}:`, begin + 1);
    assert.ok(begin >= 0 && end > begin, `${section} must exist`);
    const input = ci.slice(begin, end);
    assert.ok(input.includes('      run_playwright:\n'));
    assert.ok(input.includes('        default: false\n'));
    assert.ok(input.includes('        type: boolean\n'));
  }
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
    assert.ok(
      prefix.includes('if: ${{ inputs.run_playwright == true }}'),
      `${command} must be opt-in`,
    );
  }
  assert.ok(ci.includes('Playwright E2E tests were not run'));
});
