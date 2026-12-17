import { expect, test } from '@playwright/test';

const pages = [
  '/',
  '/live/seattle-fire/',
  '/call-types/',
  '/call-types/medic-response/',
  '/about/',
];

for (const path of pages) {
  test(`${path} carries the not-for-emergencies notice`, async ({ page }) => {
    await page.goto(path);
    const notice = page.getByTestId('emergency-notice');
    await expect(notice).toContainText('Not for emergencies. If you need help, call 911.');
    await expect(notice).toContainText('unofficial');
  });
}

test('home page links to each board and shows feed status', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-board-card]')).toHaveCount(2);
  await expect(page.locator('[data-board-card="seattle-fire"] [data-board-status]')).not.toHaveText(
    'Checking feed…',
  );
  await page.locator('[data-board-card="san-francisco-fire"]').click();
  await expect(page).toHaveURL(/\/live\/san-francisco-fire\/$/);
});

test('explainer lists how each agency publishes the call type', async ({ page }) => {
  await page.goto('/call-types/automatic-fire-alarm/');
  const table = page.getByRole('table');
  await expect(table).toContainText('Seattle');
  await expect(table).toContainText('Automatic Fire Alarm Resd');
  await expect(table).toContainText('San Francisco');
  await expect(table).toContainText('Alarms');

  const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
  expect(JSON.parse(jsonLd ?? '{}')).toMatchObject({ '@type': 'Article' });
});

test('board pages credit the source dataset and its license', async ({ page }) => {
  await page.goto('/live/san-francisco-fire/');
  await expect(page.getByRole('link', { name: /Dispatched Calls for Service/ })).toHaveAttribute(
    'href',
    /data\.sfgov\.org/,
  );
  await expect(page.getByRole('link', { name: /PDDL/ })).toBeVisible();
});

const ORIGIN = 'https://fire.hardenwallace.dev';

test('sitemap lists boards and explainers at the production origin', async ({ request }) => {
  const body = await (await request.get('/sitemap.xml')).text();
  expect(body).toContain(`<loc>${ORIGIN}/live/seattle-fire/</loc>`);
  expect(body).toContain(`<loc>${ORIGIN}/call-types/aid-response/</loc>`);
  expect(body).not.toMatch(/localhost|127\.0\.0\.1/);
});

test('robots.txt points at the production sitemap', async ({ request }) => {
  const body = await (await request.get('/robots.txt')).text();
  expect(body).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  expect(body).toContain('Disallow: /api/');
});

for (const path of ['/', '/live/seattle-fire/', '/call-types/medic-response/', '/about/']) {
  test(`${path} has production canonical, social and structured data URLs`, async ({ page }) => {
    await page.goto(path);
    const head = page.locator('head');
    await expect(head.locator('link[rel="canonical"]')).toHaveAttribute('href', `${ORIGIN}${path}`);
    await expect(head.locator('meta[property="og:url"]')).toHaveAttribute(
      'content',
      `${ORIGIN}${path}`,
    );
    await expect(head.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      `${ORIGIN}/og.png`,
    );
    await expect(head.locator('meta[name="twitter:card"]')).toHaveAttribute(
      'content',
      'summary_large_image',
    );
    const jsonLd = await head.locator('script[type="application/ld+json"]').allTextContents();
    for (const block of jsonLd) {
      const data = JSON.parse(block) as { url?: string };
      if (data.url) expect(data.url).toBe(`${ORIGIN}${path}`);
    }
  });
}

test('the Open Graph image is served', async ({ request }) => {
  const response = await request.get('/og.png');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');
});

test('every page credits the author and links to the source', async ({ page }) => {
  await page.goto('/call-types/');
  const credit = page.getByTestId('credit');
  await expect(credit.getByRole('link', { name: 'Harden Wallace' })).toHaveAttribute(
    'href',
    'https://hardenwallace.dev/projects/fire-ems-live',
  );
  await expect(credit.getByRole('link', { name: 'Source code on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/devdadmax/fire-ems-live',
  );
});

test('unknown pages get the 404 page', async ({ page }) => {
  const response = await page.goto('/no-such-page/');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
});
