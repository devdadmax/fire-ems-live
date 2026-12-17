import { defineConfig } from 'astro/config';
import { PRODUCTION_URL } from './site/src/lib/site';

// Canonical URLs, the sitemap, robots.txt and social cards use this origin. Override it with
// SITE_URL only when deploying a copy somewhere else.
const site = process.env['SITE_URL'] ?? PRODUCTION_URL;

export default defineConfig({
  site,
  srcDir: './site/src',
  publicDir: './site/public',
  outDir: './dist/site',
  trailingSlash: 'always',
  // Stylesheets are always linked, never inlined, so the CSP can forbid inline styles.
  build: { format: 'directory', inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
});
