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

test('sitemap lists boards and explainers', async ({ request }) => {
  const body = await (await request.get('/sitemap.xml')).text();
  expect(body).toContain('/live/seattle-fire/');
  expect(body).toContain('/call-types/aid-response/');
});

test('unknown pages get the 404 page', async ({ page }) => {
  const response = await page.goto('/no-such-page/');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
});
