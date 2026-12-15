import { expect, test } from '@playwright/test';
import { ingest, seattleNow } from './helpers';

test.beforeAll(async ({ request }) => {
  await ingest(request, 'seattle-fire');
  await ingest(request, 'san-francisco-fire');
});

test.describe('Seattle board', () => {
  test('shows recorded calls newest first with block-level medical locations', async ({ page }) => {
    await page.goto('/live/seattle-fire/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Seattle fire and EMS calls');

    const calls = page.getByTestId('calls').locator('li.call');
    await expect(calls.first()).toBeVisible();
    expect(await calls.count()).toBe(100);

    const times = await calls
      .locator('time')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('datetime') ?? ''));
    expect([...times].sort().reverse()).toEqual(times);

    const medicalAddresses = await page
      .locator('li.call[data-category="medical"] .call-meta')
      .allTextContents();
    expect(medicalAddresses.length).toBeGreaterThan(0);
    for (const address of medicalAddresses) {
      expect(address).not.toMatch(/^\d+[A-Za-z]?\s(?!block of)/);
    }
  });

  test('filters by category', async ({ page }) => {
    await page.goto('/live/seattle-fire/');
    await expect(page.locator('li.call[data-category="medical"]').first()).toBeVisible();

    await page.locator('label.chip[data-category="medical"]').click();
    await expect(page.locator('li.call[data-category="medical"]')).toHaveCount(0);
    await expect(page.locator('li.call').first()).toBeVisible();

    await page.locator('label.chip[data-category="medical"]').click();
    await expect(page.locator('li.call[data-category="medical"]').first()).toBeVisible();
  });

  test('links call types to their explainers', async ({ page }) => {
    await page.goto('/live/seattle-fire/');
    await page
      .locator('li.call .call-type a', { hasText: /^Aid Response$/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/call-types\/aid-response\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Aid Response');
  });

  test('summarizes the stored week', async ({ page }) => {
    await page.goto('/live/seattle-fire/');
    const summary = page.getByTestId('summary');
    await expect(summary.locator('[data-summary-total]')).toHaveText(/^[\d,]+ calls$/);
    await expect(summary.locator('[data-summary-hours] div')).toHaveCount(24);
    await expect(summary.locator('[data-summary-peak]')).toContainText('Busiest hour');
    await expect(summary.locator('[data-summary-mix] li').first()).toContainText('Medical');
  });

  test('pushes new calls and feed status to an open board without a reload', async ({
    page,
    request,
  }) => {
    await page.goto('/live/seattle-fire/');
    await expect(page.getByTestId('live-dot')).toHaveAttribute('data-connected', 'true');

    const incident = `FTEST${Date.now()}`;
    await ingest(request, 'seattle-fire', [
      {
        incident_number: incident,
        type: 'Fire in Building',
        datetime: seattleNow(),
        address: '600 4th Ave',
        latitude: '47.6036',
        longitude: '-122.3297',
      },
    ]);

    const arrived = page.locator('li.call').first();
    await expect(arrived).toContainText('Fire in Building');
    await expect(arrived).toHaveAttribute('data-new', 'true');
    await expect(arrived).toHaveAttribute('data-id', `seattle-fire:${incident}`);
    // A fire call keeps its published address; only medical and unclassified calls are generalized.
    await expect(arrived).toContainText('600 4th Ave');
    await expect(page.getByTestId('feed-status')).toHaveAttribute('data-state', 'ok');
  });
});

test.describe('San Francisco board', () => {
  test('groups unit rows into calls and lists the units', async ({ page }) => {
    await page.goto('/live/san-francisco-fire/');
    const withUnits = page.locator('li.call', { hasText: 'Units:' });
    await expect(withUnits.first()).toBeVisible();
    await expect(page.getByText('publishes this dataset once a day')).toBeVisible();
  });
});

test('does not show a call twice when the feed repeats it', async ({ page, request }) => {
  await ingest(request, 'seattle-fire');
  await page.goto('/live/seattle-fire/');
  await expect(page.locator('li.call').first()).toBeVisible();
  const ids = await page
    .locator('li.call')
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset['id']));
  expect(new Set(ids).size).toBe(ids.length);
});
