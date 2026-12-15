import type { APIRoute } from 'astro';
import { BOARDS } from '../../../src/shared/boards';
import { CALL_TYPES } from '../../../src/shared/call-types';

export const GET: APIRoute = ({ site }) => {
  const paths = [
    '/',
    '/about/',
    '/call-types/',
    ...BOARDS.map((board) => `/live/${board.id}/`),
    ...CALL_TYPES.map((type) => `/call-types/${type.slug}/`),
  ];
  const urls = paths
    .map((path) => `  <url><loc>${new URL(path, site).toString()}</loc></url>`)
    .join('\n');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml' } },
  );
};
