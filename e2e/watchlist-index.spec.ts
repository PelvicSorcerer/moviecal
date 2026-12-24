import { expect, test } from './test-fixtures';
import { E2E_PERSONAL_WATCHLIST_ID } from '../src/lib/e2e/fixtures';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';

test('Back and Forward show what changed on a list, and the sort stays', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession([TEST_TMDB_IDS.MATRIX]);
  await page.goto('/watchlist');
  await expect(page.getByText('1 to watch')).toBeVisible();

  await page.getByRole('link', { name: 'My watchlist' }).click();
  await page.waitForURL(`**/watchlist/${E2E_PERSONAL_WATCHLIST_ID}`);
  await page.getByLabel('Sort movies').selectOption('title');
  await page.getByRole('button', { name: 'Mark as watched' }).click();
  await expect(page.getByRole('button', { name: 'Watched (1)' })).toBeVisible();

  await page.goBack();
  await expect(page.getByText('Everything watched')).toBeVisible();

  await page.goForward();
  await page.waitForURL(`**/watchlist/${E2E_PERSONAL_WATCHLIST_ID}?sort=title`, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Watched (1)' })).toBeVisible();
  await expect(page).toHaveURL(/\?sort=title$/);
});
