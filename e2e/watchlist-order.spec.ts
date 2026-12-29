import {
  E2E_LIST_ORDERS_COOKIE,
  E2E_PERSONAL_WATCHLIST_ID,
} from '../src/lib/e2e/fixtures';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';
import { expect, test } from './test-fixtures';

const LIST_PATH = `/watchlist/${E2E_PERSONAL_WATCHLIST_ID}`;

test('an arranged list opens in its order, and an import goes below it', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession([TEST_TMDB_IDS.MATRIX]);
  await context.addCookies([{
    name: E2E_LIST_ORDERS_COOKIE,
    url: baseURL!,
    value: JSON.stringify({ [E2E_PERSONAL_WATCHLIST_ID]: [`e2e-watchlist-item-${TEST_TMDB_IDS.MATRIX}`] }),
  }]);

  await page.goto(`/watchlist/import?list=${E2E_PERSONAL_WATCHLIST_ID}`);
  await page.getByLabel('Movie titles').fill('Inception (2010)');
  await page.getByRole('button', { name: 'Find matches' }).click();
  await page.getByRole('button', { name: 'Save 1 movie' }).click();
  await page.getByRole('link', { name: 'View list' }).click();

  const titles = page.getByRole('main').getByRole('heading', { level: 3 });
  await expect(titles).toHaveText(['The Matrix', 'Not placed yet'], { timeout: 20_000 });
  await expect(page.getByRole('list', { name: 'Not placed yet' })).toContainText('Inception');
  await expect(page.getByLabel('Sort movies')).toHaveValue('custom');

  // Another sort is for this visit only, unless the address names it.
  await page.getByLabel('Sort movies').selectOption('release-soonest');
  await expect(page).toHaveURL(`${LIST_PATH}?sort=release-soonest`);
  await page.reload();
  await expect(titles).toHaveText(['Inception', 'Left theaters']);
  await page.goto(LIST_PATH);
  await expect(titles).toHaveText(['The Matrix', 'Not placed yet']);
});
