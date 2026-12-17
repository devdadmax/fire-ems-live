import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations },
          // Tests reuse fixed timestamps, so cached results would leak between them. The cache
          // logic is tested on its own with an in-memory cache.
          cache: false,
          // Tests must never reach a real feed; unmatched outbound requests fail loudly.
          outboundService: () =>
            new Response('Network access is disabled in tests', { status: 599 }),
        },
      }),
    ],
    test: {
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/setup.ts'],
    },
  };
});
