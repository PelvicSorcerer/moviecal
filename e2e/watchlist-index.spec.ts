import { chooseFromMenu } from './menus';
import { expect, test } from './test-fixtures';
import {
  createE2EWatchlistItem,
  E2E_PERSONAL_WATCHLIST_ID,
  E2E_USER,
  E2E_USER_COOKIE,
  E2E_WATCHLIST_COOKIE,
  serializeE2EWatchlistItems,
} from '../src/lib/e2e/fixtures';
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
  await chooseFromMenu(page, 'Title: A–Z');
  await page.getByRole('button', { name: 'Mark as watched' }).click();
  await expect(page.getByRole('button', { name: 'Watched (1)' })).toBeVisible();

  await page.goBack();
  await expect(page.getByText('Everything watched')).toBeVisible();

  await page.goForward();
  await page.waitForURL(`**/watchlist/${E2E_PERSONAL_WATCHLIST_ID}?sort=title`, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Watched (1)' })).toBeVisible();
  await expect(page).toHaveURL(/\?sort=title$/);
});

test('someone new is welcomed, then told once about the calendar', async ({
  baseURL,
  context,
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession([]);
  await page.goto('/watchlist');
  await expect(page.getByRole('heading', { name: 'Welcome to MovieCal' })).toBeVisible();

  await page.getByRole('link', { name: 'Find a movie' }).click();
  await page.waitForURL(`**/search?list=${E2E_PERSONAL_WATCHLIST_ID}`);

  // They signed up just now and add a movie that isn't out yet.
  const item = createE2EWatchlistItem(TEST_TMDB_IDS.MATRIX);
  await context.addCookies([
    {
      name: E2E_USER_COOKIE,
      value: JSON.stringify({ ...E2E_USER, created_at: new Date().toISOString() }),
      url: baseURL,
    },
    {
      name: E2E_WATCHLIST_COOKIE,
      value: serializeE2EWatchlistItems([
        { ...item, movie: { ...item.movie, releaseDate: '2099-03-05' } },
      ]),
      url: baseURL,
    },
  ]);
  await page.goto('/watchlist');
  const tip = page.getByRole('heading', { name: 'See these dates in your calendar' });
  await expect(tip).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Welcome to MovieCal' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Close this tip' }).click();
  await expect(tip).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('Next out: The Matrix')).toBeVisible();
  await expect(tip).toHaveCount(0);

  // Neither comes back, even with the list empty again.
  await seedAuthenticatedSession([]);
  await page.reload();
  await expect(page.getByText('No movies yet')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Welcome to MovieCal' })).toHaveCount(0);
});
