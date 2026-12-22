import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateAll, generateFromDatasource } from '../src/core/generator.js';
import type { Datasource, DatasourceConfig, EmbedocConfig, GeneratorConfig } from '../src/types/index.js';

describe('generator output paths', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'embedoc-generator-'));
    await mkdir(join(dir, 'templates'), { recursive: true });
    await writeFile(join(dir, 'templates', 't.hbs'), '{{table_name}}\n');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const exists = (path: string) => access(path).then(() => true, () => false);

  async function generate(records: Record<string, unknown>[], outputPath: string) {
    const datasource: Datasource = {
      type: 'memory',
      query: async () => records,
      getAll: async () => records,
      close: async () => {},
    };
    const dsConfig: DatasourceConfig = { type: 'memory', generators: [{ output_path: outputPath, template: 't.hbs' }] };
    const config: EmbedocConfig = { version: '1.0', targets: [], templates_dir: join(dir, 'templates') };
    return generateFromDatasource('t', dsConfig, datasource, config);
  }

  it('writes no file outside the directory output_path names before its placeholders', async () => {
    const results = await generate(
      [{ table_name: '../../escaped' }, { table_name: 'users' }],
      `${dir}/out/tables/{table_name}.md`
    );
    expect(results.map((r) => r.success)).toEqual([false, true]);
    expect(results[0]?.error?.message).toContain('is outside');
    expect(await exists(join(dir, 'escaped.md'))).toBe(false);
    expect(await readFile(join(dir, 'out/tables/users.md'), 'utf-8')).toBe('users\n');
  });

  it('accepts values that stay inside it, including a directory and a name prefix', async () => {
    const results = await generate(
      [{ table_name: 'sub/inner' }, { table_name: 'x/../y' }],
      `${dir}/out/t_{table_name}.md`
    );
    expect(results.map((r) => r.success)).toEqual([true, true]);
    expect(await exists(join(dir, 'out/t_sub/inner.md'))).toBe(true);
    expect(await exists(join(dir, 'out/y.md'))).toBe(true);
  });
});

describe('generator input that cannot be honoured', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'embedoc-generator-'));
    await mkdir(join(dir, 'templates'), { recursive: true });
    await mkdir(join(dir, 'out'), { recursive: true });
    await writeFile(join(dir, 'templates', 't.hbs'), '{{id}}\n');
    await writeFile(join(dir, 'templates', 'u.hbs'), 'other {{id}}\n');
    await writeFile(join(dir, 'out', 'kept.md'), 'kept\n');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const exists = (path: string) => access(path).then(() => true, () => false);

  async function generate(
    records: Record<string, unknown>[],
    generators: GeneratorConfig[],
    options: { datasourceName?: string; generatorName?: string } = {}
  ) {
    const datasource: Datasource = {
      type: 'memory',
      query: async () => records,
      getAll: async () => records,
      close: async () => {},
    };
    const config: EmbedocConfig = {
      version: '1.0',
      targets: [],
      templates_dir: join(dir, 'templates'),
      datasources: { t: { type: 'memory', generators }, plain: { type: 'memory' } },
    };
    return generateAll(config, { t: datasource, plain: datasource }, options);
  }

  const page = (extra: Partial<GeneratorConfig> = {}): GeneratorConfig => ({
    output_path: `${dir}/out/{id}.md`,
    template: 't.hbs',
    overwrite: true,
    ...extra,
  });

  it('rejects a datasource or a generator that does not exist, and writes nothing', async () => {
    await expect(generate([{ id: 'a' }], [page()], { datasourceName: 'nope' })).rejects.toThrow('nope');
    await expect(generate([{ id: 'a' }], [page()], { generatorName: 'nope.hbs' })).rejects.toThrow('nope.hbs');
    await expect(
      generate([{ id: 'a' }], [page()], { datasourceName: 'plain', generatorName: 't.hbs' })
    ).rejects.toThrow('t.hbs');
    expect(await exists(join(dir, 'out/a.md'))).toBe(false);
  });

  it('accepts a datasource without generators', async () => {
    await expect(generate([{ id: 'a' }], [page()], { datasourceName: 'plain' })).resolves.toEqual([]);
  });

  it('fails the second record or generator that names the same output, without writing it', async () => {
    const results = await generate([{ id: 'a' }, { id: 'a' }], [page(), page({ template: 'u.hbs' })]);
    expect(results.map((r) => r.success)).toEqual([true, false, false, false]);
    expect(results[1]?.error?.message).toContain('more than one record');
    expect(await readFile(join(dir, 'out/a.md'), 'utf-8')).toBe('a\n');
  });

  for (const [name, record] of [['missing', {}], ['null', { id: null }], ['empty', { id: '' }]] as const) {
    it(`fails a record whose output_path column is ${name}, and prunes nothing`, async () => {
      const results = await generate([{ id: 'a' }, record], [page({ prune: true })]);
      expect(results.map((r) => r.success)).toEqual([true, false]);
      expect(results[1]?.error?.message).toContain('{id}');
      expect(await exists(join(dir, 'out/.md'))).toBe(false);
      expect(await exists(join(dir, 'out/kept.md'))).toBe(true);
    });
  }

  it('prunes nothing when a record of the generator fails', async () => {
    const results = await generate([{ id: 'a' }, { id: 'a' }], [page({ prune: true })]);
    expect(results.map((r) => r.success)).toEqual([true, false]);
    expect(await exists(join(dir, 'out/kept.md'))).toBe(true);
  });

  it('prunes when its records are written or skipped', async () => {
    await writeFile(join(dir, 'out/a.md'), 'old\n');
    const results = await generate([{ id: 'a' }], [page({ prune: true, overwrite: false })]);
    expect(results.map((r) => [r.skipped, r.removed ?? false])).toEqual([[true, false], [false, true]]);
    expect(await exists(join(dir, 'out/kept.md'))).toBe(false);
  });

  it('rejects a where column that no record has, and prunes nothing', async () => {
    await expect(
      generate([{ id: 'a' }], [page({ prune: true, where: { hasPag: 'true' } })])
    ).rejects.toThrow('where.hasPag');
    expect(await exists(join(dir, 'out/kept.md'))).toBe(true);
  });

  it('accepts a where column that only some records have, and any column with no records', async () => {
    const results = await generate([{ id: 'a' }, { id: 'b', draft: 'no' }], [page({ where: { draft: 'no' } })]);
    expect(results.map((r) => r.filePath)).toEqual([`${dir}/out/b.md`]);
    await expect(generate([], [page({ where: { draft: 'no' } })])).resolves.toEqual([]);
  });
});
