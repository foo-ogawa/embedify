/**
 * Datasources of the public API of other languages (python, php, go, rust). An extractor written with
 * the language's standard tools lists the declarations ({@link RawApi}); this module turns them into
 * the same records as the `typescript` datasource.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ApiMember,
  ApiMemberKind,
  ApiParameter,
  ApiSignature,
  ApiSymbol,
  ApiSymbolKind,
  Datasource,
  DatasourceConfig,
  QueryResult,
} from '../types/index.js';
import {
  HIDDEN_TAGS,
  KIND_INFO,
  commonDirectory,
  readApiOptions,
  sortAndLink,
  sourceLocation,
  toPosix,
  type ApiOptions,
  type ParsedDoc,
  type PlacedSymbol,
} from './api-record.js';
import { filterRows } from './filter.js';

/** A signature as an extractor lists it. `file` is relative to the working directory or absolute. */
export interface RawSignature {
  code: string;
  doc?: string;
  parameters: Omit<ApiParameter, 'description'>[];
  returns: string | null;
  typeParameters?: string[];
  file: string;
  line: number;
}

export interface RawMember {
  name: string;
  kind: ApiMemberKind;
  static?: boolean;
  readonly?: boolean;
  optional?: boolean;
  protected?: boolean;
  abstract?: boolean;
  type?: string | null;
  doc?: string;
  signatures?: RawSignature[];
  file: string;
  line: number;
}

export interface RawSymbol {
  /** Modules the declaration is named under, from the root (Rust). Tells same-named ones apart. */
  module?: string[];
  name: string;
  kind: ApiSymbolKind;
  /** Display name of the kind when it differs from the default (e.g. `Struct`, `Trait`). */
  label?: string;
  doc?: string;
  code?: string | null;
  typeParameters?: string[];
  extends?: string[];
  implements?: string[];
  signatures?: RawSignature[];
  members?: RawMember[];
  abstract?: boolean;
  file: string;
  line: number;
}

export interface RawApi {
  symbols: RawSymbol[];
}

/** A doc comment with no tags: everything is the summary. */
export function plainDoc(text: string): ParsedDoc {
  return { summary: text.trim(), tags: [], parameters: new Map(), typeParameters: new Map(), returns: '' };
}

/** A file of `extractors/`, shipped next to `dist/` and `src/`. */
export function extractorPath(name: string): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    const candidate = join(dir, 'extractors', name);
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error(`Extractor not found: extractors/${name}`);
}

/** Run a language tool and return its standard output. */
export function runTool(
  label: string,
  command: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string> } = {}
): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error: NodeJS.ErrnoException) => {
      fail(
        error.code === 'ENOENT'
          ? new Error(
              `The "${label}" datasource needs "${command}", which was not found. Install it or set "command" on the datasource.`
            )
          : error
      );
    });
    child.on('close', (code) => {
      if (code === 0) done(Buffer.concat(out).toString('utf8'));
      else {
        fail(
          new Error(
            `The "${label}" datasource failed: ${command} ${args.join(' ')} exited with ${String(code)}\n` +
              Buffer.concat(err).toString('utf8').trim()
          )
        );
      }
    });
  });
}

/** `paths` as a non-empty list of strings, from a config key. */
export function pathList(config: DatasourceConfig, key: string, label: string): string[] {
  const value = config[key];
  if (!Array.isArray(value) || value.length === 0 || !value.every((v) => typeof v === 'string')) {
    throw new Error(`${label} datasource requires "${key}" (a list of paths)`);
  }
  return value as string[];
}

/**
 * The record name of each declaration: its own name, or with its modules (`middleware.Middleware`)
 * when the same name is
 * declared in another module too (the one at the root keeps the plain name). Declarations that no
 * module tells apart are an error, as their pages would collide.
 */
function recordNames(symbols: RawSymbol[], label: string): string[] {
  const byName = new Map<string, RawSymbol[]>();
  for (const raw of symbols) {
    const same = byName.get(raw.name) ?? [];
    const other = same.find((s) => (s.module ?? []).join('::') === (raw.module ?? []).join('::'));
    if (other) {
      throw new Error(
        `${label} datasource: two declarations named "${raw.name}" (${other.file}:${other.line} and ${raw.file}:${raw.line}); their pages would collide`
      );
    }
    byName.set(raw.name, [...same, raw]);
  }
  return symbols.map((raw) => (byName.get(raw.name)!.length > 1 ? [...(raw.module ?? []), raw.name].join('.') : raw.name));
}

export abstract class LanguageApiDatasource implements Datasource {
  protected readonly common: ApiOptions;
  protected readonly command: string;
  private data: QueryResult | null = null;

  constructor(
    readonly type: string,
    /** Name of the type in error messages, e.g. `Python`. */
    protected readonly label: string,
    /** Fence language of the code blocks. */
    private readonly language: string,
    config: DatasourceConfig,
    defaultCommand: string
  ) {
    this.common = readApiOptions(config, label);
    const command = config['command'];
    if (command !== undefined && typeof command !== 'string') {
      throw new Error(`${label} datasource "command" must be a string`);
    }
    this.command = command ?? defaultCommand;
  }

  /** The declarations, and the directories the source paths are shown relative to. */
  protected abstract extract(cwd: string): Promise<{ api: RawApi; roots: string[] }>;

  protected parseDoc(text: string): ParsedDoc {
    return plainDoc(text);
  }

  private async loadData(): Promise<QueryResult> {
    if (this.data !== null) return this.data;
    const cwd = process.cwd();
    const { api, roots } = await this.extract(cwd);
    const rootDirs = roots.map((r) => resolve(cwd, r));
    const displayDir = rootDirs.length === 1 ? rootDirs[0]! : commonDirectory(rootDirs.map((r) => join(r, '_')));
    this.data = this.records(api, cwd, displayDir);
    return this.data;
  }

  private records(api: RawApi, cwd: string, displayDir: string): ApiSymbol[] {
    const source = (file: string, line: number) => sourceLocation(resolve(cwd, file), line, this.common, cwd, displayDir);
    const hidden = (doc: ParsedDoc) =>
      doc.tags.some((t) => HIDDEN_TAGS.has(t.tag) || (this.common.excludeInternal && t.tag === 'internal'));
    const signature = (raw: RawSignature): ApiSignature => {
      const doc = this.parseDoc(raw.doc ?? '');
      return {
        code: raw.code,
        summary: doc.summary,
        tags: doc.tags,
        typeParameters: (raw.typeParameters ?? []).map((name) => ({
          name,
          constraint: null,
          default: null,
          description: doc.typeParameters.get(name) ?? '',
        })),
        parameters: raw.parameters.map((p) => ({ ...p, description: doc.parameters.get(p.name) ?? '' })),
        returns: raw.returns === null ? null : { type: raw.returns, description: doc.returns },
        source: source(raw.file, raw.line),
      };
    };
    const member = (raw: RawMember): ApiMember | null => {
      const doc = this.parseDoc(raw.doc ?? '');
      if (hidden(doc)) return null;
      return {
        name: raw.name,
        kind: raw.kind,
        static: raw.static ?? false,
        readonly: raw.readonly ?? false,
        optional: raw.optional ?? false,
        protected: raw.protected ?? false,
        abstract: raw.abstract ?? false,
        type: raw.type ?? null,
        summary: doc.summary,
        tags: doc.tags,
        signatures: (raw.signatures ?? []).map(signature),
        source: source(raw.file, raw.line),
      };
    };

    const shown = api.symbols
      .map((raw) => ({ raw, doc: this.parseDoc(raw.doc ?? '') }))
      .filter(({ doc }) => !hidden(doc));
    const names = recordNames(shown.map((s) => s.raw), this.label);
    const symbols: PlacedSymbol[] = [];
    for (const [index, { raw, doc }] of shown.entries()) {
      const name = names[index]!;
      const info = KIND_INFO[raw.kind];
      const category = doc.tags.find((t) => t.tag === 'category');
      const hasPage = this.common.pages.has(raw.kind);
      symbols.push({
        symbol: {
          language: this.language,
          name,
          kind: raw.kind,
          kindLabel: raw.label ?? info.label,
          kindDir: info.dir,
          category: category ? category.text.trim() || null : null,
          summary: doc.summary,
          tags: doc.tags,
          code: raw.code ?? null,
          typeParameters: (raw.typeParameters ?? []).map((name) => ({
            name,
            constraint: null,
            default: null,
            description: doc.typeParameters.get(name) ?? '',
          })),
          extends: raw.extends ?? [],
          implements: raw.implements ?? [],
          signatures: (raw.signatures ?? []).map(signature),
          members: (raw.members ?? []).map(member).filter((m): m is ApiMember => m !== null),
          source: source(raw.file, raw.line),
          abstract: raw.abstract ?? false,
          hasPage,
          page: hasPage ? `${info.dir}/${name}.md` : null,
          referenceOf: null,
          links: [],
        },
        position: [toPosix(relative(cwd, resolve(cwd, raw.file))), raw.line],
      });
    }
    return sortAndLink(symbols, this.common.sort);
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    return filterRows(await this.loadData(), sql, params);
  }

  async getAll(): Promise<QueryResult> {
    return this.loadData();
  }

  async close(): Promise<void> {
    this.data = null;
  }
}
