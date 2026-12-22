/**
 * `embedoc watch` rebuilds the documents that change, shows failures, and does
 * not rebuild because of its own writes.
 */

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const CLI = resolve('dist/cli.js');

let dir: string;
let child: ChildProcess | undefined;
let output: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'embedoc-watch-'));
  output = '';
});
afterEach(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise((done) => child!.once('exit', done));
    child.kill('SIGKILL');
    await exited;
  }
  child = undefined;
  await rm(dir, { recursive: true });
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const block = '<!--@embedoc:stamp-->\nold\n<!--@embedoc:end-->\n';
const rebuilds = () => output.match(/Rebuilding \d+ document/g)?.length ?? 0;

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
}

/** Start watching a project whose renderer writes a different output on every run. */
async function watch(pattern: string): Promise<void> {
  await put('names.csv', 'name\nfirst\n');
  await put(
    '.embedoc/renderers/index.ts',
    "export const embeds = { stamp: { dependsOn: ['names'], async render(ctx) {\n" +
      "  const rows = await ctx.datasources['names'].getAll();\n" +
      "  return { content: rows.map((r) => r.name).join(',') + ' ' + process.hrtime.bigint() };\n" +
      '} } };\n'
  );
  await put(
    'embedoc.config.yaml',
    `version: "1.0"\ntargets:\n  - pattern: "${pattern}"\n    comment_style: html\n` +
      'datasources:\n  names:\n    type: csv\n    path: ./names.csv\n'
  );
  child = spawn('node', [CLI, 'watch'], { cwd: dir });
  child.stdout!.on('data', (chunk) => (output += chunk));
  child.stderr!.on('data', (chunk) => (output += chunk));
  await until(() => output.includes('Watching for changes'));
  await sleep(1000);
}

async function until(condition: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out. Output of watch:\n${output}`);
    await sleep(50);
  }
}

const contains = (path: string, pattern: RegExp) => async () =>
  pattern.test(await readFile(join(dir, path), 'utf-8'));

describe('embedoc watch', () => {
  it('rebuilds a changed and an added document of a glob target, once each', async () => {
    await put('docs/a.md', block);
    await watch('./docs/**/*.md');

    await put('docs/a.md', `# A\n${block}`);
    await until(contains('docs/a.md', /first \d+/));
    await sleep(1500);
    expect(rebuilds()).toBe(1);

    await put('docs/sub/b.md', block);
    await until(contains('docs/sub/b.md', /first \d+/));
    await sleep(1500);
    expect(rebuilds()).toBe(2);

    await put('names.csv', 'name\nsecond\n');
    await until(contains('docs/a.md', /second \d+/));
    await until(contains('docs/sub/b.md', /second \d+/));
    await sleep(1500);
    expect(rebuilds()).toBe(3);

    // A later edit of a document watch wrote is a change again.
    await put('docs/a.md', `# Again\n${block}`);
    await until(contains('docs/a.md', /# Again\n<!--@embedoc:stamp-->\nsecond \d+/));
  }, 60_000);

  it('does not watch node_modules or .git', async () => {
    await put('node_modules/p/readme.md', block);
    await put('.git/notes.md', block);
    await watch('**/*.md');

    await put('node_modules/p/readme.md', `# changed\n${block}`);
    await put('.git/notes.md', `# changed\n${block}`);
    await sleep(2000);
    expect(rebuilds()).toBe(0);

    await put('new.md', block);
    await until(contains('new.md', /first \d+/));
  }, 60_000);

  it('shows the error of a document that fails', async () => {
    await put('doc.md', block);
    await watch('./doc.md');

    await put('doc.md', '<!--@embedoc:missing-->\nold\n<!--@embedoc:end-->\n');
    await until(() => output.includes('Unknown embed "missing"'));
    expect(output).toContain('Failed: 1');
    expect(output).not.toContain('No markers updated');
  }, 60_000);
});
