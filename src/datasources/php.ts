/**
 * PHP datasource: the classes, interfaces, traits, enums and functions declared under the source
 * directories, read with Reflection. Reading them loads (runs) the files.
 */

import { resolve } from 'node:path';
import type { DatasourceConfig } from '../types/index.js';
import { parseDocComment, type ParsedDoc } from './api-record.js';
import { LanguageApiDatasource, extractorPath, pathList, runTool, type RawApi } from './language.js';

/** A PHPDoc comment: JSDoc-like tags, with the type written before the name in `@param`. */
export function parsePhpDoc(raw: string): ParsedDoc {
  if (!raw.startsWith('/**')) return parseDocComment('/** */');
  const doc = parseDocComment(raw);
  doc.parameters = new Map();
  for (const line of raw.split(/\r?\n/)) {
    const match = /@param\s+(?:[^$\n]*?\s)?(?:\.\.\.|&)?(\$\w+)\s*(.*?)\s*(?:\*\/\s*)?$/.exec(line);
    if (match) doc.parameters.set(match[1]!.slice(1), match[2]!);
  }
  const returns = /^(?:\{[^}]*\}|[^\s<({]+(?:[<({][^\n]*?[>)}])?)\s*([\s\S]*)$/.exec(doc.returns);
  if (returns) doc.returns = returns[1]!;
  return doc;
}

export class PhpDatasource extends LanguageApiDatasource {
  private readonly sourceDirs: string[];
  private readonly namespace: string;

  constructor(config: DatasourceConfig) {
    super('php', 'PHP', 'php', config, 'php');
    this.sourceDirs = pathList(config, 'source_dirs', 'PHP');
    const namespace = config['namespace'];
    if (namespace !== undefined && typeof namespace !== 'string') {
      throw new Error('PHP datasource "namespace" must be a string');
    }
    this.namespace = namespace ?? '';
  }

  protected override parseDoc(text: string): ParsedDoc {
    return parsePhpDoc(text);
  }

  protected async extract(cwd: string): Promise<{ api: RawApi; roots: string[] }> {
    const dirs = this.sourceDirs.map((d) => resolve(cwd, d));
    const output = await runTool(this.type, this.command, [extractorPath('php_api.php'), this.namespace, ...dirs], { cwd });
    return { api: JSON.parse(output) as RawApi, roots: this.sourceDirs };
  }
}

export function createPhpDatasource(config: DatasourceConfig): PhpDatasource {
  return new PhpDatasource(config);
}
