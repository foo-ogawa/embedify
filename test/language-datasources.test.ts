/**
 * The python, php, go and rust datasources on the fixtures in test/fixtures/lang-api. The extractor
 * outputs are committed (fake-tool.sh prints them), so these run without the toolchains;
 * test/toolchains runs the same datasources with the real ones.
 */

import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

  it('reads __all__.extend and append, and fails when the names are not literal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'embedoc-py-'));
    const init = (tail: string) =>
      writeFile(join(dir, '__init__.py'), `def a(): pass\ndef b(): pass\ndef c(): pass\n__all__ = ["a"]\n${tail}\n`);
    const read = async () => (await createDatasource({ type: 'python', package_dir: dir })).getAll();
    try {
      await init('__all__.extend(["b"])\n__all__.append("c")\n__all__.sort()\n__all__.reverse()');
      expect((await read()).map((r) => r['name'])).toEqual(['a', 'b', 'c']);
      for (const tail of ['__all__.extend(other.__all__)', '__all__.remove("a")']) {
        await init(tail);
        await expect(read()).rejects.toThrow('__init__.py:5');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads the package with python3', async () => {
    const real = await createDatasource(CONFIGS.python);
    expect(await real.getAll()).toEqual(await records('python'));
  });
});

describe('php datasource', () => {
  it('lists classes, interfaces, enums and functions, without @internal ones', async () => {
    const rows = await records('php');
    expect(names(rows)).toEqual(['Trait:Logs', 'Class:Node', 'Class:Leaf', 'Interface:Named', 'Enumeration:Color', 'Class:Store', 'Function:openStore', 'Function:closeStore']);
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

  it('keeps trait methods, functions declared inside blocks, and namespaces that only contain the own one', async () => {
    const rows = await records('php');
    const log = member(byName(rows, 'Store'), 'log').signatures[0]!;
    expect(log.code).toContain('(MyShop\\Receipt $receipt)');
    expect(byName(rows, 'closeStore').signatures[0]!.code).toBe('function closeStore(Store $store): ?Other\\Shop\\Report');
  });

  it('writes self, static and parent as the source does', async () => {
    const rows = await records('php');
    const link = member(byName(rows, 'Node'), 'link').signatures[0]!;
    expect(link.parameters.map((p) => p.type)).toEqual(['?self', 'Node']);
    expect(link.returns).toMatchObject({ type: 'static' });
    expect(member(byName(rows, 'Node'), 'next').type).toBe('?self');
    expect(member(byName(rows, 'Leaf'), 'up').signatures[0]!.code).toBe('public function up(parent $node): ?parent');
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
    expect(names(rows)).toEqual([
      'Variable:MAX_ITEMS', 'Type Alias:Items', 'Function:count', 'Struct:hooks.Store', 'Struct:hooks.Named',
      'Enumeration:Color', 'Trait:Named', 'Struct:StoreOptions', 'Struct:Store', 'Function:open',
    ]);
    const store = byName(rows, 'Store');
    expect(store.implements).toEqual(['Named']);
    expect(store.members.map((m) => m.name)).toEqual(['add', 'flush']);
    expect(member(store, 'add').signatures[0]!.code).toBe('pub fn add(&mut self, item: &T, times: usize) -> &mut Self');
    expect(member(store, 'flush').signatures[0]!.code).toBe('pub async fn flush(&self) -> Result<(), std::io::Error>');
    expect(byName(rows, 'StoreOptions').members.map((m) => m.name)).toEqual(['label', 'color']);
    expect(byName(rows, 'open').signatures[0]!.code).toBe('pub fn open(options: StoreOptions, tags: &[&str]) -> Box<dyn Named>');
  });

  it('keeps where clauses, and reads a module that re-exports the crate root once', async () => {
    const rows = await records('rust'); // the fixture has `pub mod prelude { pub use crate::*; }`
    expect(byName(rows, 'count').signatures[0]!.code).toBe(
      "pub fn count<I, F>(items: I, make: F) -> usize where I: IntoIterator, I::Item: AsRef<str>, F: for<'a> Fn(&'a str) -> &'a str"
    );
  });

  it('gives a name declared in two modules a page of its own', async () => {
    const rows = await records('rust');
    // The one at the crate root keeps its name and page; the other is named with its module.
    expect(byName(rows, 'Store').page).toBe('classes/Store.md');
    expect(byName(rows, 'hooks.Store').page).toBe('classes/hooks.Store.md');
    expect(byName(rows, 'Named').kindLabel).toBe('Trait');
    expect(byName(rows, 'hooks.Named').page).toBe('classes/hooks.Named.md');
    expect(byName(rows, 'open').links.find((l) => l.name.endsWith('StoreOptions'))!.page).toBe('classes/StoreOptions.md');
    // A generator writes one file per record with `{name}.md`; the page links must name that file.
    for (const r of rows.filter((r) => r.page !== null)) expect(r.page).toBe(`${r.kindDir}/${r.name}.md`);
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
