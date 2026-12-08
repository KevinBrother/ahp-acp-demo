import { execFile } from 'node:child_process';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// A new project on each start keeps agent edits out of the checkout.
export async function createWorkspace() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'ahp-acp-workshop-')));
  await writeFile(
    join(dir, 'greet.ts'),
    'export function greet(name: string): string {\n  return "Hello, " + name;\n}\n',
  );
  await run('git', ['init', '--quiet'], { cwd: dir });
  await run('git', ['add', '--', 'greet.ts'], { cwd: dir });
  return dir;
}

export async function greetingDiff(dir: string) {
  const { stdout } = await run(
    'git',
    ['--no-pager', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--', 'greet.ts'],
    { cwd: dir, maxBuffer: 512 * 1024 },
  );
  return stdout;
}
