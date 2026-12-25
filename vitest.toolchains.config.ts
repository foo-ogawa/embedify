import { defineConfig } from 'vitest/config';

// The tests that need the python, php, go and rust toolchains (`npm run test:toolchains`).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/toolchains/**/*.test.ts'],
  },
});
