import { expect, test } from './test-fixtures';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';

test('a pasted list is matched, checked and saved', async ({
  page,
  getPersonalWatchlistViaApi,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/watchlist');
  await page.getByRole('link', { name: 'Import a list' }).click();
  // The dev server may still be compiling the page on its first visit.
  await expect(page.getByRole('heading', { level: 1, name: 'Import a list' }))
    .toBeVisible({ timeout: 20_000 });

  await page.getByLabel('Movie titles').fill('1. Inception (2010)\n2. matrix\n3. Not a real film');
  await page.getByRole('button', { name: 'Find matches' }).click();

  await expect(page.getByRole('heading', { name: 'Matched (1)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Check these (2)' })).toBeVisible();
  expect((await getPersonalWatchlistViaApi()).items).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);

  await page.getByRole('button', { name: 'Choose The Matrix' }).click();
  await page.getByRole('button', { name: 'Remove 3. Not a real film' }).click();
  await page.getByRole('button', { name: 'Save 2 movies' }).click();

  await expect(page.getByText('Added 2 movies.')).toBeVisible();
  expect(
    (await getPersonalWatchlistViaApi()).items.map((item) => item.movie.tmdbId).sort(),
  ).toEqual([TEST_TMDB_IDS.INCEPTION, TEST_TMDB_IDS.MATRIX].sort());
  await page.getByRole('link', { name: 'View list' }).click();
  // Lists open on soonest first, which leaves out movies this old.
  await page.getByRole('button', { name: 'Show latest first' }).click();
  await expect(page.getByRole('heading', { name: 'Inception' })).toBeVisible();
});

test('importing needs a signed-in user', async ({ page }) => {
  await page.goto('/watchlist/import');
  await expect(page).toHaveURL(/\/sign-in\?/);
});
