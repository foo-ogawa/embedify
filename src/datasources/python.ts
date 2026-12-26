/** Python datasource: the names of a package's `__all__`, read with the standard `ast` module. */

import { resolve } from 'node:path';
import type { DatasourceConfig } from '../types/index.js';
import { LanguageApiDatasource, extractorPath, runTool, type RawApi } from './language.js';

export class PythonDatasource extends LanguageApiDatasource {
  private readonly packageDir: string;

  constructor(config: DatasourceConfig) {
    super('python', 'Python', 'python', config, 'python3');
    const packageDir = config['package_dir'];
    if (typeof packageDir !== 'string' || packageDir === '') {
      throw new Error('Python datasource requires "package_dir" (the directory with __init__.py)');
    }
    this.packageDir = packageDir;
  }

  protected async extract(cwd: string): Promise<{ api: RawApi; roots: string[] }> {
    const output = await runTool(this.type, this.command, [extractorPath('python_api.py'), resolve(cwd, this.packageDir)], { cwd });
    return { api: JSON.parse(output) as RawApi, roots: [this.packageDir] };
  }
}

export function createPythonDatasource(config: DatasourceConfig): PythonDatasource {
  return new PythonDatasource(config);
}
