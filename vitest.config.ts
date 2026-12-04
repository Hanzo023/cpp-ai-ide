import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
      exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
      environment: 'node',
      fileParallelism: false,
      testTimeout: 30_000,
    },
  })
);
