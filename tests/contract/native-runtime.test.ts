import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
it('validates all seed examples in native Node ESM', () => {
  const script = `import {demoPublications} from './examples/surfaces.ts'; import {parseMessages,applyMessages} from './src/a2ui/adapter.ts'; for (const p of demoPublications) applyMessages(null,parseMessages(p.messages),p.id);`;
  expect(() =>
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      stdio: 'pipe',
    }),
  ).not.toThrow();
});
