/** Datasource configs of the fixtures; `command` is set by the tests that use the fake tool. */

import type { DatasourceConfig } from '../../../src/types/index.js';

const DIR = 'test/fixtures/lang-api';

export const CONFIGS: Record<'python' | 'php' | 'go' | 'rust', DatasourceConfig> = {
  python: { type: 'python', package_dir: `${DIR}/python/shop`, pages: ['class', 'enum', 'function'] },
  php: { type: 'php', source_dirs: [`${DIR}/php/src`], pages: ['class', 'enum', 'function'] },
  go: { type: 'go', package_dirs: [`${DIR}/go/shop`], pages: ['class', 'enum', 'function'] },
  rust: { type: 'rust', manifest_path: `${DIR}/rust/Cargo.toml`, pages: ['class', 'enum', 'function'] },
};
