export const SITE_NAME = 'Fire/EMS Live';
export const SITE_DESCRIPTION =
  'An unofficial board of fire and EMS calls from public open 911 data, with plain-English explainers for each call type.';

/** Where the site is deployed. Canonical URLs, the sitemap and social cards use this origin. */
export const PRODUCTION_URL = 'https://fire.hardenwallace.dev';

export const AUTHOR = { name: 'Harden Wallace', url: 'https://hardenwallace.dev' } as const;
export const PROJECT_PAGE_URL = 'https://hardenwallace.dev/projects/fire-ems-live';
export const SOURCE_URL = 'https://github.com/devdadmax/fire-ems-live';

export const OG_IMAGE = {
  path: '/og.png',
  width: 1200,
  height: 630,
  alt: 'Fire/EMS Live: fire and EMS calls from public 911 data, with call type explainers.',
} as const;
