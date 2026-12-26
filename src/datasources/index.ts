/**
 * Datasource Factory
 */

import type {
  Datasource,
  DatasourceConfig,
  EmbedocConfig,
  CustomDatasourceDefinition,
} from '../types/index.js';
import { createSqliteDatasource } from './sqlite.js';
import { createCsvDatasource } from './csv.js';
import { createJsonDatasource } from './json.js';
import { createYamlDatasource } from './yaml.js';
import { createGlobDatasource } from './glob.js';
import { createTypeScriptDatasource } from './typescript.js';
import { createPythonDatasource } from './python.js';
import { createPhpDatasource } from './php.js';
import { createGoDatasource } from './go.js';
import { createRustDatasource } from './rust.js';

export { SqliteDatasource, createSqliteDatasource } from './sqlite.js';
export { CsvDatasource, createCsvDatasource } from './csv.js';
export { JsonDatasource, createJsonDatasource } from './json.js';
export { YamlDatasource, createYamlDatasource } from './yaml.js';
export { GlobDatasource, createGlobDatasource } from './glob.js';
export { TypeScriptDatasource, createTypeScriptDatasource } from './typescript.js';
export { PythonDatasource, createPythonDatasource } from './python.js';
export { PhpDatasource, createPhpDatasource } from './php.js';
export { GoDatasource, createGoDatasource } from './go.js';
export { RustDatasource, createRustDatasource } from './rust.js';

/**
 * Create a datasource from config.
 * Checks custom types first, then falls back to built-in types.
 */
export async function createDatasource(
  config: DatasourceConfig,
  customTypes?: Record<string, CustomDatasourceDefinition>
): Promise<Datasource> {
  if (customTypes && Object.hasOwn(customTypes, config.type)) {
    return customTypes[config.type]!.create(config);
  }

  switch (config.type) {
    case 'sqlite':
      return createSqliteDatasource(config);
    case 'csv':
      return createCsvDatasource(config);
    case 'json':
      return createJsonDatasource(config);
    case 'yaml':
      return createYamlDatasource(config);
    case 'glob':
      return createGlobDatasource(config);
    case 'typescript':
      return createTypeScriptDatasource(config);
    case 'python':
      return createPythonDatasource(config);
    case 'php':
      return createPhpDatasource(config);
    case 'go':
      return createGoDatasource(config);
    case 'rust':
      return createRustDatasource(config);
    default:
      throw new Error(`Unknown datasource type: "${config.type}". Register custom types in datasources_dir.`);
  }
}

/**
 * Initialize all datasources from config
 */
export async function initializeDatasources(
  config: EmbedocConfig,
  customTypes?: Record<string, CustomDatasourceDefinition>
): Promise<Record<string, Datasource>> {
  const datasources: Record<string, Datasource> = {};

  if (config.datasources) {
    for (const [name, dsConfig] of Object.entries(config.datasources)) {
      datasources[name] = await createDatasource(dsConfig, customTypes);
    }
  }

  return datasources;
}

/**
 * Close all datasources
 */
export async function closeDatasources(
  datasources: Record<string, Datasource>
): Promise<void> {
  for (const ds of Object.values(datasources)) {
    await ds.close();
  }
}
