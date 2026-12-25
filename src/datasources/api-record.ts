/**
 * The record of an API datasource (ApiSymbol) and what every language datasource does the same way:
 * kinds and page directories, doc comments, type names that link to other records, and ordering.
 */

import { dirname, relative, sep } from 'node:path';
import type {
  ApiLinkTarget,
  ApiSignature,
  ApiSource,
  ApiSymbol,
  ApiSymbolKind,
  ApiTag,
  ApiTypeParameter,
  DatasourceConfig,
} from '../types/index.js';

export const KIND_INFO: Record<ApiSymbolKind, { label: string; dir: string }> = {
  namespace: { label: 'Namespace', dir: 'namespaces' },
  enum: { label: 'Enumeration', dir: 'enumerations' },
  class: { label: 'Class', dir: 'classes' },
  interface: { label: 'Interface', dir: 'interfaces' },
  type: { label: 'Type Alias', dir: 'type-aliases' },
  variable: { label: 'Variable', dir: 'variables' },
  function: { label: 'Function', dir: 'functions' },
  reference: { label: 'Reference', dir: 'references' },
};

/** Tags that always hide a symbol or member. */
export const HIDDEN_TAGS = new Set(['hidden', 'ignore']);

/** A documentation comment split into its parts. */
export interface ParsedDoc {
  summary: string;
  /** Block tags other than the ones below, in source order. */
  tags: ApiTag[];
  /** `@param name description` */
  parameters: Map<string, string>;
  /** `@template T description` */
  typeParameters: Map<string, string>;
  /** `@returns description` */
  returns: string;
}

export const EMPTY_DOC: ParsedDoc = {
  summary: '',
  tags: [],
  parameters: new Map(),
  typeParameters: new Map(),
  returns: '',
};

/** Trim blank lines around a block and the indentation all its lines share. */
function trimBlock(lines: string[]): string {
  while (lines.length > 0 && lines[0]!.trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  return lines.join('\n');
}

/**
 * Positions of block tags (`@name` at the start of the line or after
 * whitespace) outside inline code spans.
 */
function blockTagPositions(line: string): number[] {
  const positions: number[] = [];
  let span = 0; // length of the backtick run that opened the current code span
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '`') {
      let run = 1;
      while (line[i + run] === '`') run++;
      if (span === 0) span = run;
      else if (run === span) span = 0;
      i += run - 1;
      continue;
    }
    if (
      span === 0 &&
      line[i] === '@' &&
      (i === 0 || /\s/.test(line[i - 1]!)) &&
      /[A-Za-z]/.test(line[i + 1] ?? '')
    ) {
      positions.push(i);
    }
  }
  return positions;
}

/**
 * Parse a `/** ... *\/` comment. A block tag is `@name` at the start of a line
 * or after whitespace, outside fenced code and inline code, so `@decorator`
 * lines in an example are code, not tags (the compiler's own JSDoc parser
 * takes them for tags). Indentation inside the comment is kept.
 */
export function parseDocComment(raw: string): ParsedDoc {
  const body = raw.replace(/^\/\*\*/, '').replace(/\*\/$/, '');
  const lines = body.split(/\r?\n/).map((line, i) => {
    if (i === 0) return line.trim();
    return line.replace(/^\s*\*(?: |(?=\S)|$)/, '').replace(/\s+$/, '');
  });

  const blocks: { tag: string | null; lines: string[] }[] = [{ tag: null, lines: [] }];
  let fence: string | null = null;
  for (const line of lines) {
    const fenceMatch = /^\s*(```+|~~~+)/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) fence = marker[0]!.repeat(marker.length);
      else if (marker.startsWith(fence)) fence = null;
    }
    const positions = fence === null && !fenceMatch ? blockTagPositions(line) : [];
    if (positions.length === 0) {
      blocks[blocks.length - 1]!.lines.push(line);
      continue;
    }
    const before = line.slice(0, positions[0]).replace(/\s+$/, '');
    if (before !== '') blocks[blocks.length - 1]!.lines.push(before);
    positions.forEach((start, k) => {
      const segment = line.slice(start, positions[k + 1] ?? line.length).replace(/\s+$/, '');
      const m = /^@([A-Za-z][\w-]*)\s*([\s\S]*)$/.exec(segment)!;
      blocks.push({ tag: m[1]!, lines: [m[2]!] });
    });
  }

  const doc: ParsedDoc = {
    summary: trimBlock(blocks[0]!.lines),
    tags: [],
    parameters: new Map(),
    typeParameters: new Map(),
    returns: '',
  };
  for (const block of blocks.slice(1)) {
    const tag = block.tag!;
    const text = trimBlock(block.lines);
    if (tag === 'param' || tag === 'template' || tag === 'typeParam') {
      // `@param {type} [name=default] - description`
      const m = /^(?:\{[^}]*\}\s*)?\[?([\w$.]+)(?:=[^\]]*)?\]?\s*(?:-\s*)?([\s\S]*)$/.exec(text);
      if (m) {
        const map = tag === 'param' ? doc.parameters : doc.typeParameters;
        // A dotted name documents a property of a parameter, not the parameter.
        if (!m[1]!.includes('.') && !map.has(m[1]!)) map.set(m[1]!, m[2]!.trim());
      }
    } else if (tag === 'returns' || tag === 'return') {
      doc.returns = text.replace(/^\{[^}]*\}\s*/, '');
    } else {
      doc.tags.push({ tag, text });
    }
  }
  return doc;
}

export function toPosix(p: string): string {
  return p.split(sep).join('/');
}

export function commonDirectory(files: string[]): string {
  const parts = files.map((f) => dirname(f).split(sep));
  const first = parts[0] ?? [];
  let length = first.length;
  for (const p of parts) {
    let i = 0;
    while (i < length && i < p.length && p[i] === first[i]) i++;
    length = i;
  }
  return first.slice(0, length).join(sep) || sep;
}

/** `{@link Target}`, `{@link Target|text}`, `{@link Target text}` (also linkcode / linkplain). */
export const INLINE_LINK = /\{@link(?:code|plain)?\s+([^}|\s]+)(?:\s*\|\s*|\s+)?([^}]*)\}/g;

/** Kinds a name written in a type position can refer to. */
export const TYPE_KINDS = new Set<ApiSymbolKind>(['class', 'interface', 'enum', 'type', 'namespace']);

/** Text ending in `typeof `, after which a type refers to a value. */
export const AFTER_TYPEOF = /\btypeof\s+$/;

/**
 * Record on each symbol which `{@link ...}` targets and type names refer to an
 * exported symbol of the same datasource, so a renderer of one record can link them.
 */
function resolveLinks(records: ApiSymbol[]): void {
  const byName = new Map(records.map((r) => [r.name, r]));
  const namesType = (symbol: ApiSymbol): boolean => {
    const target = symbol.referenceOf === null ? symbol : byName.get(symbol.referenceOf);
    return target !== undefined && TYPE_KINDS.has(target.kind);
  };
  for (const record of records) {
    const texts: string[] = [];
    const types: string[] = [...record.extends, ...record.implements];
    const collect = (summary: string, tags: ApiTag[]) => {
      texts.push(summary, ...tags.map((t) => t.text));
    };
    const collectTypeParameters = (params: ApiTypeParameter[]) => {
      for (const p of params) types.push(p.constraint ?? '', p.default ?? '');
    };
    const collectSignature = (sig: ApiSignature) => {
      collect(sig.summary, sig.tags);
      texts.push(...sig.parameters.map((p) => p.description));
      types.push(...sig.parameters.map((p) => p.type));
      collectTypeParameters(sig.typeParameters);
      if (sig.returns) {
        texts.push(sig.returns.description);
        types.push(sig.returns.type);
      }
    };
    collect(record.summary, record.tags);
    collectTypeParameters(record.typeParameters);
    record.signatures.forEach(collectSignature);
    for (const member of record.members) {
      collect(member.summary, member.tags);
      if (member.type !== null) types.push(member.type);
      member.signatures.forEach(collectSignature);
    }
    const found = new Map<string, ApiLinkTarget>();
    const targets: string[] = record.referenceOf ? [record.referenceOf] : [];
    for (const text of texts) {
      for (const match of text.matchAll(INLINE_LINK)) targets.push(match[1]!);
    }
    // A name in a type refers to an exported type (to a value only after `typeof`):
    // the built-in `string` is not an exported function of that name.
    for (const type of types) {
      let before = '';
      for (const part of splitTypeText(type)) {
        const named = part.identifier ? byName.get(part.text) : undefined;
        if (named && (namesType(named) || AFTER_TYPEOF.test(before))) targets.push(part.text);
        before += part.text;
      }
    }
    for (const target of targets) {
      if (found.has(target)) continue;
      const [name, ...rest] = target.split(/[.#]/);
      const symbol = byName.get(name ?? '');
      if (!symbol) continue;
      found.set(target, {
        target,
        name: symbol.name,
        kind: symbol.kind,
        kindDir: symbol.kindDir,
        page: symbol.page,
        member: rest.length > 0 ? rest.join('.') : null,
      });
    }
    record.links = [...found.values()];
  }
}

/**
 * Split type text into identifiers and the text between them. Identifiers
 * inside string literals are not identifiers. A renderer links the identifiers
 * that name exported symbols; the datasource lists them in `links`.
 */
export function splitTypeText(text: string): { text: string; identifier: boolean }[] {
  const parts: { text: string; identifier: boolean }[] = [];
  const pattern = /(['"`])(?:\\.|(?!\1)[^\\])*\1|[A-Za-z_$][\w$]*/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const isIdentifier = match[1] === undefined;
    // A property name after `.` (as in `typeof x.y`) is not a type name.
    const afterDot = text[match.index - 1] === '.';
    if (!isIdentifier || afterDot) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index), identifier: false });
    parts.push({ text: match[0], identifier: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), identifier: false });
  return parts;
}

/** Order of UTF-16 code units (so `Middleware.ts` comes before `decorators.ts`). */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Case-insensitive order, then code units to break ties. */
export function compareText(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The options every API datasource takes. */
export interface ApiOptions {
  /** Kinds whose symbols get a page of their own. */
  pages: Set<ApiSymbolKind>;
  excludeInternal: boolean;
  sourceLinkTemplate: string | null;
  gitRevision: string | null;
  sort: 'source-order' | 'alphabetical';
}

/** Read and check the common options. `label` names the datasource type in the error messages. */
export function readApiOptions(config: DatasourceConfig, label: string): ApiOptions {
  const template = config['source_link_template'];
  if (template !== undefined && typeof template !== 'string') {
    throw new Error(`${label} datasource "source_link_template" must be a string`);
  }
  const revision = config['git_revision'];
  if (typeof template === 'string' && template.includes('{gitRevision}') && typeof revision !== 'string') {
    throw new Error(`${label} datasource "source_link_template" uses {gitRevision}; set "git_revision" (e.g. main)`);
  }
  const sort = config['sort'];
  if (sort !== undefined && sort !== 'source-order' && sort !== 'alphabetical') {
    throw new Error(`${label} datasource "sort" must be "source-order" or "alphabetical"`);
  }
  const pages = config['pages'];
  if (pages !== undefined && (!Array.isArray(pages) || !pages.every((k) => typeof k === 'string' && k in KIND_INFO))) {
    throw new Error(`${label} datasource "pages" must be a list of kinds (${Object.keys(KIND_INFO).join(', ')})`);
  }
  const excludeInternal = config['exclude_internal'];
  if (excludeInternal !== undefined && typeof excludeInternal !== 'boolean') {
    throw new Error(`${label} datasource "exclude_internal" must be true or false`);
  }
  return {
    pages: new Set((pages as ApiSymbolKind[] | undefined) ?? []),
    excludeInternal: excludeInternal ?? true,
    sourceLinkTemplate: template ?? null,
    gitRevision: typeof revision === 'string' ? revision : null,
    sort: sort ?? 'source-order',
  };
}

/** Where a declaration is, with its source link. `file` is absolute. */
export function sourceLocation(
  file: string,
  line: number,
  options: Pick<ApiOptions, 'sourceLinkTemplate' | 'gitRevision'>,
  baseDir: string,
  displayDir: string
): ApiSource {
  const path = toPosix(relative(baseDir, file));
  let url: string | null = null;
  if (options.sourceLinkTemplate) {
    url = options.sourceLinkTemplate
      .replace(/\{gitRevision\}/g, options.gitRevision ?? '')
      .replace(/\{path\}/g, () => path.split('/').map(encodeURIComponent).join('/'))
      .replace(/\{line\}/g, String(line));
  }
  return { file: toPosix(relative(displayDir, file)), path, line, url };
}

/** A record and the `[path, position]` it is declared at. */
export interface PlacedSymbol {
  symbol: ApiSymbol;
  position: [string, number];
}

/** Order the records and resolve their links. */
export function sortAndLink(symbols: PlacedSymbol[], sort: ApiOptions['sort']): ApiSymbol[] {
  symbols.sort((a, b) => {
    if (sort === 'source-order') {
      const byPath = compareCodeUnits(a.position[0], b.position[0]);
      if (byPath !== 0) return byPath;
      if (a.position[1] !== b.position[1]) return a.position[1] - b.position[1];
    }
    return compareText(a.symbol.name, b.symbol.name);
  });
  const records = symbols.map((s) => s.symbol);
  resolveLinks(records);
  return records;
}
