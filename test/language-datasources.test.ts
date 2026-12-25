/**
 * The python, php, go and rust datasources on the fixtures in test/fixtures/lang-api. The extractor
 * outputs are committed (fake-tool.sh prints them), so these run without the toolchains;
 * test/toolchains runs the same datasources with the real ones.
 */

import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { createDatasource } from '../src/datasources/index.js';
import { parsePhpDoc } from '../src/datasources/php.js';
import { renderApiPage } from '../src/helpers/api-markdown.js';
import type { ApiSymbol, DatasourceConfig } from '../src/types/index.js';
import { CONFIGS } from './fixtures/lang-api/configs.js';

const FAKE = resolve('test/fixtures/lang-api/fake-tool.sh');

async function records(language: keyof typeof CONFIGS, extra: Partial<DatasourceConfig> = {}): Promise<ApiSymbol[]> {
  const fake = language === 'rust' ? { target_dir: 'test/fixtures/lang-api/rust-golden' } : {};
  const ds = await createDatasource({ ...CONFIGS[language], command: FAKE, ...fake, ...extra });
  return (await ds.getAll()) as unknown as ApiSymbol[];
}

const names = (rows: ApiSymbol[]) => rows.map((r) => `${r.kindLabel}:${r.name}`);
const byName = (rows: ApiSymbol[], name: string) => rows.find((r) => r.name === name)!;
const member = (symbol: ApiSymbol, name: string) => symbol.members.find((m) => m.name === name)!;

describe('python datasource', () => {
  it('lists the names of __all__ with their members and signatures', async () => {
    const rows = await records('python');
    expect(names(rows)).toEqual(['Enumeration:Color', 'Class:StoreOptions', 'Class:Store', 'Function:open', 'Variable:MAX_ITEMS']);
    const store = byName(rows, 'Store');
    expect(store.members.map((m) => `${m.kind}:${m.name}`)).toEqual([
      'constructor:constructor',
      'accessor:size',
      'method:add',
      'method:empty',
    ]);
    expect(member(store, 'add').signatures[0]!.code).toBe('def add(self, item: str, *, times: int=1) -> None');
    expect(member(store, 'empty').static).toBe(true);
    const page = renderApiPage(store);
    expect(page).toContain('```python');
    expect(page).toContain('[`StoreOptions`](../classes/StoreOptions.md)');
    expect(store.source).toMatchObject({ file: 'store.py', path: 'test/fixtures/lang-api/python/shop/store.py' });
  });

  it('reads the package with python3', async () => {
    const real = await createDatasource(CONFIGS.python);
    expect(await real.getAll()).toEqual(await records('python'));
  });
});

describe('php datasource', () => {
  it('lists classes, interfaces, enums and functions, without @internal ones', async () => {
    const rows = await records('php');
    expect(names(rows)).toEqual(['Interface:Named', 'Enumeration:Color', 'Class:Store', 'Function:openStore']);
    const store = byName(rows, 'Store');
    expect(store.implements).toEqual(['Named']);
    expect(store.members.map((m) => m.name)).not.toContain('raw');
    const add = member(store, 'add').signatures[0]!;
    expect(add.parameters.map((p) => [p.name, p.description])).toEqual([
      ['item', 'The item to add'],
      ['times', 'How often'],
    ]);
    expect(add.returns).toEqual({ type: 'self', description: 'The same store' });
    expect(renderApiPage(byName(rows, 'openStore'))).toContain('[`Color`](../enumerations/Color.md)');
  });

  it('reads @param and @return of PHPDoc, where the type comes first', () => {
    const doc = parsePhpDoc('/**\n * Text.\n * @param array<string, int> $map The map\n * @return list<Foo> All of them\n */');
    expect(doc.parameters.get('map')).toBe('The map');
    expect(doc.returns).toBe('All of them');
  });
});

describe('go datasource', () => {
  it('lists the exported declarations of the packages', async () => {
    const rows = await records('go');
    expect(names(rows)).toEqual(['Variable:MaxItems', 'Type Alias:Color', 'Interface:Named', 'Struct:Store', 'Function:Open']);
    const store = byName(rows, 'Store');
    expect(store.members.map((m) => m.name)).toEqual(['Label', 'Add', 'Name']);
    expect(member(store, 'Add').signatures[0]!.code).toBe('func (s *Store) Add(item string) (int, error)');
    expect(renderApiPage(byName(rows, 'Open'))).toContain('[`Store`](../classes/Store.md)');
  });
});

describe('rust datasource', () => {
  it('lists the items reachable from the crate root', async () => {
    const rows = await records('rust');
    expect(names(rows)).toEqual(['Variable:MAX_ITEMS', 'Type Alias:Items', 'Enumeration:Color', 'Trait:Named', 'Struct:StoreOptions', 'Struct:Store', 'Function:open']);
    const store = byName(rows, 'Store');
    expect(store.implements).toEqual(['Named']);
    expect(store.members.map((m) => m.name)).toEqual(['add', 'flush']);
    expect(member(store, 'add').signatures[0]!.code).toBe('pub fn add(&mut self, item: &T, times: usize) -> &mut Self');
    expect(member(store, 'flush').signatures[0]!.code).toBe('pub async fn flush(&self) -> Result<(), std::io::Error>');
    expect(byName(rows, 'StoreOptions').members.map((m) => m.name)).toEqual(['label', 'color']);
    expect(byName(rows, 'open').signatures[0]!.code).toBe('pub fn open(options: StoreOptions, tags: &[&str]) -> Box<dyn Named>');
  });

  it('fails on a rustdoc JSON format it does not know', async () => {
    const { readRustdoc } = await import('../src/datasources/rust.js');
    expect(() => readRustdoc(JSON.stringify({ format_version: 1, root: 0, index: {} }), '.')).toThrow(/format_version 1/);
  });
});

describe('language datasources', () => {
  it('say what is missing when the tool is not installed', async () => {
    await expect(records('go', { command: 'no-such-go' })).rejects.toThrow('needs "no-such-go"');
  });

  it('need their source settings', async () => {
    await expect(createDatasource({ type: 'php' })).rejects.toThrow('"source_dirs"');
    await expect(createDatasource({ type: 'python' })).rejects.toThrow('"package_dir"');
  });
});
