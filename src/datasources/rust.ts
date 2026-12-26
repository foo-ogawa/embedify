/**
 * Rust datasource: the items reachable from a library crate's root, read from rustdoc's JSON output.
 * The format is unstable, so only the format versions below are read; the crate is documented with
 * `RUSTC_BOOTSTRAP=1` so that a stable toolchain can write it.
 */

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ApiSymbolKind, DatasourceConfig } from '../types/index.js';
import { LanguageApiDatasource, runTool, type RawApi, type RawMember, type RawSignature, type RawSymbol } from './language.js';

/** rustdoc JSON `format_version`s this reader understands. */
export const RUSTDOC_FORMATS = [61];

type Json = any;

interface Item {
  id: number;
  crate_id: number;
  name: string | null;
  visibility: string | Json;
  docs: string | null;
  span: { filename: string; begin: [number, number] } | null;
  inner: Record<string, Json>;
}

interface Crate {
  format_version: number;
  root: number;
  index: Record<string, Item>;
}

function unknown(what: string, value: Json): never {
  throw new Error(`Rust datasource: unknown ${what} in rustdoc JSON: ${JSON.stringify(value).slice(0, 200)}`);
}

const kindOf = (value: Record<string, Json>): [string, Json] => Object.entries(value)[0]!;

/** Type expressions as Rust source. */
export function typeText(type: Json): string {
  if (type === 'infer') return '_';
  const [kind, value] = kindOf(type);
  switch (kind) {
    case 'resolved_path':
      return pathText(value);
    case 'dyn_trait':
      return `dyn ${[...value.traits.map((t: Json) => pathText(t.trait)), ...(value.lifetime ? [value.lifetime] : [])].join(' + ')}`;
    case 'generic':
    case 'primitive':
      return value;
    case 'tuple':
      return `(${value.map(typeText).join(', ')}${value.length === 1 ? ',' : ''})`;
    case 'slice':
      return `[${typeText(value)}]`;
    case 'array':
      return `[${typeText(value.type)}; ${value.len}]`;
    case 'impl_trait':
      return `impl ${value.map(boundText).join(' + ')}`;
    case 'borrowed_ref':
      return `&${value.lifetime ? `${value.lifetime} ` : ''}${value.is_mutable ? 'mut ' : ''}${typeText(value.type)}`;
    case 'raw_pointer':
      return `*${value.is_mutable ? 'mut' : 'const'} ${typeText(value.type)}`;
    case 'qualified_path':
      return value.trait && value.trait.path !== ''
        ? `<${typeText(value.self_type)} as ${pathText(value.trait)}>::${value.name}`
        : `${typeText(value.self_type)}::${value.name}`;
    case 'function_pointer': {
      const inputs = value.sig.inputs.map(([, t]: [string, Json]) => typeText(t)).join(', ');
      return `fn(${inputs})${value.sig.output ? ` -> ${typeText(value.sig.output)}` : ''}`;
    }
    default:
      return unknown('type', type);
  }
}

function argsText(args: Json): string {
  if (!args) return '';
  const [kind, value] = kindOf(args);
  if (kind === 'angle_bracketed') {
    const parts = [
      ...value.args.map((a: Json) => {
        if (a === 'infer') return '_';
        const [k, v] = kindOf(a);
        return k === 'type' ? typeText(v) : k === 'lifetime' ? v : v.expr;
      }),
      ...value.constraints.map((c: Json) =>
        c.binding.equality ? `${c.name} = ${typeText(c.binding.equality.type)}` : `${c.name}: ${c.binding.constraint.map(boundText).join(' + ')}`
      ),
    ];
    return parts.length ? `<${parts.join(', ')}>` : '';
  }
  if (kind === 'parenthesized') {
    return `(${value.inputs.map(typeText).join(', ')})${value.output ? ` -> ${typeText(value.output)}` : ''}`;
  }
  return kind === 'return_type_notation' ? '(..)' : unknown('generic arguments', args);
}

function pathText(path: Json): string {
  return `${path.path}${argsText(path.args)}`;
}

/** `for<'a> `, or nothing. */
function higherRanked(params: Json[] | undefined): string {
  return params?.length ? `for<${params.map((p) => p.name).join(', ')}> ` : '';
}

function boundText(bound: Json): string {
  if (bound.trait_bound) {
    const { modifier, generic_params: params, trait } = bound.trait_bound;
    return `${modifier === 'maybe' ? '?' : ''}${higherRanked(params)}${pathText(trait)}`;
  }
  if (bound.outlives) return bound.outlives;
  if (bound.use) return `use<${bound.use.map((u: Json) => u.lifetime ?? u.param ?? u).join(', ')}>`;
  return unknown('bound', bound);
}

/** `<T: Clone, const N: usize>`, without the parameters `impl Trait` introduces. */
function genericsText(generics: Json): string {
  const params = generics.params
    .filter((p: Json) => !p.kind.type?.is_synthetic)
    .map((p: Json) => {
      if (p.kind.type) {
        const bounds = p.kind.type.bounds.map(boundText);
        const fallback = p.kind.type.default ? ` = ${typeText(p.kind.type.default)}` : '';
        return `${p.name}${bounds.length ? `: ${bounds.join(' + ')}` : ''}${fallback}`;
      }
      if (p.kind.const) return `const ${p.name}: ${typeText(p.kind.const.type)}`;
      return p.name;
    });
  return params.length ? `<${params.join(', ')}>` : '';
}

/** ` where T: Clone, 'a: 'b`, or nothing. */
function whereText(generics: Json): string {
  const predicates = generics.where_predicates.map((predicate: Json) => {
    const [kind, value] = kindOf(predicate);
    if (kind === 'bound_predicate') {
      return `${higherRanked(value.generic_params)}${typeText(value.type)}: ${value.bounds.map(boundText).join(' + ')}`;
    }
    if (kind === 'lifetime_predicate') return `${value.lifetime}: ${value.outlives.join(' + ')}`;
    if (kind === 'eq_predicate') return `${typeText(value.lhs)} = ${value.rhs.type ? typeText(value.rhs.type) : value.rhs.constant.expr}`;
    return unknown('where predicate', predicate);
  });
  return predicates.length ? ` where ${predicates.join(', ')}` : '';
}

const genericNames = (generics: Json): string[] =>
  generics.params.filter((p: Json) => !p.kind.type?.is_synthetic).map((p: Json) => p.name);

class CrateReader {
  private readonly symbols: RawSymbol[] = [];
  private readonly seen = new Map<string, RawSymbol>();
  private readonly visited = new Set<number>();
  /** The module path of the item being added. */
  private current: string[] = [];

  constructor(
    private readonly crate: Crate,
    private readonly root: string
  ) {}

  read(): RawApi {
    this.module(this.item(this.crate.root));
    return { symbols: this.symbols };
  }

  private item(id: number): Item {
    const item = this.crate.index[String(id)];
    return item ?? unknown('item id', id);
  }

  private place(item: Item): { file: string; line: number } {
    const span = item.span;
    return span ? { file: resolve(this.root, span.filename), line: span.begin[0] } : { file: this.root, line: 1 };
  }

  /** `path`: the public modules under which the items of `module` are named, from the crate root. */
  private module(module: Item, path: string[] = []): void {
    // `pub use crate::*;` in a public module leads back to a module that is being read.
    if (this.visited.has(module.id)) return;
    this.visited.add(module.id);
    for (const id of module.inner['module'].items as number[]) {
      const item = this.item(id);
      if (item.visibility !== 'public') continue;
      const [kind, value] = kindOf(item.inner);
      if (kind === 'use') this.reexport(item, value, path);
      else if (kind === 'module') this.module(item, [...path, item.name!]);
      else if (kind !== 'impl') this.add(item.name!, item, path);
    }
  }

  private reexport(use: Item, value: Json, path: string[]): void {
    const target = value.id === null ? undefined : this.crate.index[String(value.id)];
    if (value.is_glob) {
      if (target?.inner['module']) this.module(target, path);
      else unknown('glob re-export', value);
      return;
    }
    if (!target) {
      // A re-export of another crate's item: only its path is known here.
      this.current = path;
      this.push({ name: value.name, kind: 'variable', doc: use.docs ?? '', code: `pub use ${value.source};`, ...this.place(use) });
    } else if (target.inner['module']) {
      this.module(target, [...path, value.name]);
    } else {
      this.add(value.name, target, path, use.docs);
    }
  }

  private push(symbol: RawSymbol): void {
    const key = `${symbol.name}\0${symbol.kind}\0${symbol.file}:${symbol.line}`;
    const known = this.seen.get(key);
    if (known) {
      // The same item re-exported twice: it is named by its shortest path.
      if (this.current.length < known.module!.length) known.module = this.current;
      return;
    }
    symbol.module = this.current;
    this.seen.set(key, symbol);
    this.symbols.push(symbol);
  }

  private add(name: string, item: Item, path: string[], useDocs?: string | null): void {
    this.current = path;
    const [kind, value] = kindOf(item.inner);
    const base = { name, doc: item.docs ?? useDocs ?? '', ...this.place(item) };
    switch (kind) {
      case 'struct':
      case 'union': {
        const own = this.ownImpls(value.impls);
        this.push({
          ...base,
          kind: 'class',
          label: kind === 'union' ? 'Union' : 'Struct',
          typeParameters: genericNames(value.generics),
          implements: own.traits,
          members: [...this.fields(value), ...own.members],
        });
        return;
      }
      case 'enum': {
        const own = this.ownImpls(value.impls);
        this.push({
          ...base,
          kind: 'enum',
          typeParameters: genericNames(value.generics),
          implements: own.traits,
          members: [...value.variants.map((id: number) => this.variant(this.item(id))), ...own.members],
        });
        return;
      }
      case 'trait':
        this.push({
          ...base,
          kind: 'interface',
          label: 'Trait',
          typeParameters: genericNames(value.generics),
          extends: value.bounds.map(boundText),
          members: value.items.map((id: number) => this.associated(this.item(id), '')).filter(Boolean) as RawMember[],
        });
        return;
      case 'function': {
        const signature = this.signature(name, item, value, 'pub ');
        this.push({ ...base, kind: 'function', signatures: [signature] });
        return;
      }
      case 'type_alias':
        this.push({ ...base, kind: 'type', code: `pub type ${name}${genericsText(value.generics)} = ${typeText(value.type)}${whereText(value.generics)};` });
        return;
      case 'trait_alias':
        this.push({ ...base, kind: 'type', code: `pub trait ${name}${genericsText(value.generics)} = ${value.params.map(boundText).join(' + ')}${whereText(value.generics)};` });
        return;
      case 'constant':
        this.push({ ...base, kind: 'variable', code: `pub const ${name}: ${typeText(value.type)} = ${value.const.expr};` });
        return;
      case 'static':
        this.push({ ...base, kind: 'variable', code: `pub static ${name}: ${typeText(value.type)};` });
        return;
      case 'macro':
        this.push({ ...base, kind: 'function' as ApiSymbolKind, label: 'Macro', code: value });
        return;
      case 'proc_macro':
        this.push({ ...base, kind: 'function' as ApiSymbolKind, label: 'Macro', code: `${name}!` });
        return;
      default:
        unknown('item kind', kind);
    }
  }

  private fields(value: Json): RawMember[] {
    const shape = value.kind;
    const ids: (number | null)[] =
      shape === 'unit' ? [] : shape?.tuple ? shape.tuple : shape?.plain ? shape.plain.fields : (value.fields ?? []);
    return ids
      .filter((id): id is number => id !== null)
      .map((id) => this.item(id))
      .filter((field) => field.visibility === 'public')
      .map((field) => ({
        name: field.name!,
        kind: 'property' as const,
        type: typeText(field.inner['struct_field']),
        doc: field.docs ?? '',
        ...this.place(field),
      }));
  }

  private variant(item: Item): RawMember {
    const shape = item.inner['variant'].kind;
    const types = (ids: (number | null)[]) =>
      ids.map((id) => (id === null ? '_' : typeText(this.item(id).inner['struct_field'])));
    let type: string | null = null;
    if (shape.tuple) type = `(${types(shape.tuple).join(', ')})`;
    else if (shape.struct) {
      type = `{ ${shape.struct.fields.map((id: number) => `${this.item(id).name}: ${typeText(this.item(id).inner['struct_field'])}`).join(', ')} }`;
    }
    return { name: item.name!, kind: 'enum-member', type, doc: item.docs ?? '', ...this.place(item) };
  }

  /** Public methods and associated items of the inherent impls, and the traits implemented by hand. */
  private ownImpls(ids: number[]): { members: RawMember[]; traits: string[] } {
    const members: RawMember[] = [];
    const traits: string[] = [];
    for (const id of ids) {
      const impl = this.item(id).inner['impl'];
      if (impl.trait) {
        if (!impl.is_synthetic && !impl.blanket_impl) traits.push(pathText(impl.trait));
        continue;
      }
      for (const itemId of impl.items as number[]) {
        const item = this.item(itemId);
        if (item.visibility !== 'public') continue;
        const member = this.associated(item, 'pub ');
        if (member) members.push(member);
      }
    }
    return { members, traits };
  }

  /** A method, associated constant or associated type. */
  private associated(item: Item, visibility: string): RawMember | null {
    const [kind, value] = kindOf(item.inner);
    const base = { name: item.name!, doc: item.docs ?? '', ...this.place(item) };
    if (kind === 'function') {
      const signature = this.signature(item.name!, item, value, visibility);
      const method = value.sig.inputs[0]?.[0] === 'self';
      return { ...base, kind: 'method', static: !method, signatures: [signature] };
    }
    if (kind === 'assoc_const') return { ...base, kind: 'property', static: true, type: typeText(value.type) };
    if (kind === 'assoc_type') return { ...base, kind: 'property', static: true, type: value.type ? typeText(value.type) : null };
    return unknown('associated item', kind);
  }

  private signature(name: string, item: Item, value: Json, visibility: string): RawSignature {
    const header = value.header;
    const prefix = [header.is_const ? 'const ' : '', header.is_async ? 'async ' : '', header.is_unsafe ? 'unsafe ' : ''].join('');
    const inputs = value.sig.inputs as [string, Json][];
    const receiver = (type: Json): string => {
      const text = typeText(type);
      return text === 'Self' ? 'self' : text.replace(/Self$/, 'self');
    };
    const written = inputs.map(([param, type]) => (param === 'self' ? receiver(type) : `${param}: ${typeText(type)}`));
    const returns = value.sig.output ? typeText(value.sig.output) : null;
    return {
      code: `${visibility}${prefix}fn ${name}${genericsText(value.generics)}(${written.join(', ')})${returns ? ` -> ${returns}` : ''}${whereText(value.generics)}`,
      doc: item.docs ?? '',
      parameters: inputs
        .filter(([param]) => param !== 'self')
        .map(([param, type]) => ({ name: param, type: typeText(type), optional: false, rest: false, defaultValue: null })),
      returns,
      typeParameters: genericNames(value.generics),
      ...this.place(item),
    };
  }
}

/** The records of a rustdoc JSON document. `root` is the directory its spans are relative to. */
export function readRustdoc(json: string, root: string): RawApi {
  const crate = JSON.parse(json) as Crate;
  if (!RUSTDOC_FORMATS.includes(crate.format_version)) {
    throw new Error(
      `Rust datasource: rustdoc wrote JSON format_version ${crate.format_version}; this version of embedoc reads ${RUSTDOC_FORMATS.join(', ')}. ` +
        'Use a toolchain that writes a supported format, or a newer embedoc.'
    );
  }
  return new CrateReader(crate, root).read();
}

export class RustDatasource extends LanguageApiDatasource {
  private readonly manifest: string;
  private readonly features: string[];
  private readonly targetDir: string | undefined;

  constructor(config: DatasourceConfig) {
    super('rust', 'Rust', 'rust', config, 'cargo');
    const manifest = config['manifest_path'] ?? 'Cargo.toml';
    const features = config['features'] ?? [];
    const targetDir = config['target_dir'];
    if (typeof manifest !== 'string') throw new Error('Rust datasource "manifest_path" must be a string');
    if (!Array.isArray(features) || !features.every((f) => typeof f === 'string')) {
      throw new Error('Rust datasource "features" must be a list of feature names');
    }
    if (targetDir !== undefined && typeof targetDir !== 'string') {
      throw new Error('Rust datasource "target_dir" must be a string');
    }
    this.manifest = manifest;
    this.features = features as string[];
    this.targetDir = targetDir;
  }

  protected async extract(cwd: string): Promise<{ api: RawApi; roots: string[] }> {
    const manifest = resolve(cwd, this.manifest);
    const metadata = JSON.parse(
      await runTool(this.type, this.command, ['metadata', '--no-deps', '--format-version', '1', '--manifest-path', manifest], { cwd })
    ) as Json;
    const packages = metadata.packages as Json[];
    const own = packages.find((p) => resolve(p.manifest_path) === manifest) ?? (packages.length === 1 ? packages[0] : undefined);
    const lib = own?.targets.find((t: Json) => t.kind.some((k: string) => ['lib', 'rlib', 'proc-macro', 'cdylib'].includes(k)));
    if (!lib) throw new Error(`Rust datasource: no library target in ${this.manifest}`);
    const target = this.targetDir ? resolve(cwd, this.targetDir) : (metadata.target_directory as string);
    const args = ['rustdoc', '--manifest-path', manifest, '--lib', '--target-dir', target];
    if (this.features.length > 0) args.push('--features', this.features.join(','));
    args.push('--', '-Z', 'unstable-options', '--output-format', 'json');
    await runTool(this.type, this.command, args, { cwd, env: { RUSTC_BOOTSTRAP: '1' } });
    const json = await readFile(join(target, 'doc', `${lib.name.replace(/-/g, '_')}.json`), 'utf8');
    return { api: readRustdoc(json, metadata.workspace_root as string), roots: [join(own.manifest_path, '..')] };
  }
}

export function createRustDatasource(config: DatasourceConfig): RustDatasource {
  return new RustDatasource(config);
}
