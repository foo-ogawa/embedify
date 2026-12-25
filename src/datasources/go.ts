/** Go datasource: the exported declarations of packages, read with `go/build` and `go/doc`. */

import { dirname, resolve } from 'node:path';
import type { DatasourceConfig } from '../types/index.js';
import { LanguageApiDatasource, extractorPath, pathList, runTool, type RawApi } from './language.js';

export class GoDatasource extends LanguageApiDatasource {
  private readonly packageDirs: string[];

  constructor(config: DatasourceConfig) {
    super('go', 'Go', 'go', config, 'go');
    this.packageDirs = pathList(config, 'package_dirs', 'Go');
  }

  protected async extract(cwd: string): Promise<{ api: RawApi; roots: string[] }> {
    const script = extractorPath('go_api.go');
    const dirs = this.packageDirs.map((d) => resolve(cwd, d));
    // The script uses only the standard library; GO111MODULE=off runs it outside any module.
    const output = await runTool(this.type, this.command, ['run', script, ...dirs], {
      cwd: dirname(script),
      env: { GO111MODULE: 'off', GOFLAGS: '-buildvcs=false', EMBEDOC_CWD: cwd },
    });
    return { api: JSON.parse(output) as RawApi, roots: this.packageDirs };
  }
}

export function createGoDatasource(config: DatasourceConfig): GoDatasource {
  return new GoDatasource(config);
}
