import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) =>
  new Response(
    `User-agent: *\nDisallow: /api/\nSitemap: ${new URL('/sitemap.xml', site).toString()}\n`,
    { headers: { 'Content-Type': 'text/plain' } },
  );
