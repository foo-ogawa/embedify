/**
 * The php, go and rust datasources with the real toolchains give the same records as the committed
 * extractor outputs (test/language-datasources.test.ts). Run with `npm run test:toolchains`.
 */

import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDatasource } from '../../src/datasources/index.js';
import type { DatasourceConfig } from '../../src/types/index.js';
import { CONFIGS } from '../fixtures/lang-api/configs.js';

const FAKE = resolve('test/fixtures/lang-api/fake-tool.sh');
const SLOW = 180_000; // go run and cargo rustdoc compile first

async function records(config: DatasourceConfig) {
  return (await createDatasource(config)).getAll();
}

describe('language datasources with their toolchains', () => {
  it.each(['php', 'go'] as const)('%s', async (language) => {
    expect(await records(CONFIGS[language])).toEqual(await records({ ...CONFIGS[language], command: FAKE }));
  }, SLOW);

  it('rust', async () => {
    const target = await mkdtemp(join(tmpdir(), 'embedoc-rustdoc-'));
    try {
      expect(await records({ ...CONFIGS.rust, target_dir: target })).toEqual(
        await records({ ...CONFIGS.rust, command: FAKE, target_dir: 'test/fixtures/lang-api/rust-golden' })
      );
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  }, SLOW);
});
