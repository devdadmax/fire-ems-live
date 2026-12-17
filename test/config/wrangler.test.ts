import { describe, expect, it } from 'vitest';
import source from '../../wrangler.jsonc?raw';

/** Drops comments and trailing commas so the JSONC config can be read with JSON.parse. */
function parseJsonc(text: string): unknown {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (ch === '\\') out += text[++i] ?? '';
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1;
    } else {
      out += ch;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

interface AssetsConfig {
  run_worker_first: string[];
  not_found_handling: string;
}
interface WranglerConfig {
  workers_dev: boolean;
  preview_urls: boolean;
  routes: { pattern: string; custom_domain?: boolean }[];
  assets: AssetsConfig;
  vars: Record<string, string>;
  d1_databases: { binding: string; database_id: string }[];
  ratelimits: { name: string; namespace_id: string; simple: { limit: number; period: number } }[];
  triggers: { crons: string[] };
  env: Record<string, Partial<WranglerConfig>>;
}

const config = parseJsonc(source) as WranglerConfig;

describe('production wrangler config', () => {
  it('serves only the custom domain', () => {
    expect(config.routes).toEqual([{ pattern: 'fire.hardenwallace.dev', custom_domain: true }]);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
  });

  it('only runs the Worker first for the API, so pages stay free static assets', () => {
    expect(config.assets.run_worker_first).toEqual(['/api/*']);
    expect(config.assets.not_found_handling).toBe('404-page');
  });

  it('keeps dev routes switched off', () => {
    expect(config.vars['DEV_ROUTES']).toBe('false');
  });

  it('polls on a five-minute cron', () => {
    expect(config.triggers.crons).toEqual(['*/5 * * * *']);
  });

  it('rate limits the API and live connections', () => {
    expect(config.ratelimits.map((r) => r.name).sort()).toEqual(['API_LIMITER', 'LIVE_LIMITER']);
    const ids = config.ratelimits.map((r) => r.namespace_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('enables dev routes only in the e2e environment, which has no custom domain', () => {
    const e2e = config.env['e2e']!;
    expect(e2e.vars?.['DEV_ROUTES']).toBe('true');
    expect(e2e.routes).toEqual([]);
    expect(e2e.triggers?.crons).toEqual([]);
    expect(e2e.assets?.run_worker_first).toContain('/__dev/*');
    expect(e2e.d1_databases?.[0]?.database_id).not.toBe(config.d1_databases[0]?.database_id);
  });
});
