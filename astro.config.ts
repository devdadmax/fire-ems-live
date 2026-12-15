import { defineConfig } from 'astro/config';

// The canonical origin is only known at deploy time; it feeds canonical URLs and the sitemap.
const site = process.env['SITE_URL'] ?? 'http://localhost:8811';

export default defineConfig({
  site,
  srcDir: './site/src',
  publicDir: './site/public',
  outDir: './dist/site',
  trailingSlash: 'always',
  build: { format: 'directory' },
  devToolbar: { enabled: false },
});
