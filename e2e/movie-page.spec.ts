import { expect, test } from './test-fixtures';

const LIST_ID = 'e2e-shared-watchlist-1';

test('a visitor opens a movie from Search, reloads it and comes back', async ({ page }) => {
  await page.goto('/search?q=matrix');
  // Anywhere on the row opens the page, not only the title.
  await page.getByRole('listitem').filter({ hasText: 'The Matrix' }).click({ position: { x: 40, y: 60 } });

  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('The Matrix');
  await expect(page).toHaveTitle('The Matrix | moviecal');
  await page.reload();
  await expect(heading).toHaveText('The Matrix');
  await expect(page.getByText('2h 16m')).toBeVisible();
  await expect(page.getByText('On your lists')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /watched/ })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('link', { name: 'Sign in to add' })).toBeVisible();

  await page.getByRole('main').getByRole('link', { name: 'Search' }).click();
  await expect(page).toHaveURL('/search?q=matrix');
  await expect(page.getByRole('heading', { name: 'The Matrix' })).toBeVisible();
});

test('someone opens a movie from a shared list with the keyboard, changes it and comes back', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await seedAuthenticatedSession({
    sharedWatchlists: [{ id: LIST_ID, name: 'Friday movie night', tmdbIds: [603, 27205] }],
  });
  await page.goto(`/watchlist/${LIST_ID}?sort=title`);
  const row = page.getByRole('link', { name: 'The Matrix' });
  await expect(row).toHaveAttribute('href', /sort%3Dtitle$/);
  await row.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Matrix');
  expect(await page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ))).toBe(true);

  await page.getByRole('button', { name: 'Change lists' }).press('Enter');
  const mine = page.getByRole('checkbox', { name: 'My watchlist' });
  await mine.press('Space');
  await expect(page.getByText('My watchlist, Friday movie night')).toBeVisible();
  await expect(mine).toBeFocused();

  const markButton = page.getByRole('button', { name: /^Mark as/ });
  await markButton.press('Enter');
  await expect(markButton).toHaveText('Mark as unwatched');
  await expect(markButton).toBeFocused();
  await expect(page.getByRole('link', { name: 'Rate on Letterboxd' }))
    .toHaveAttribute('href', 'https://letterboxd.com/tmdb/603');

  await page.getByRole('link', { name: 'Friday movie night' }).click();
  await expect(page).toHaveURL(`/watchlist/${LIST_ID}?sort=title`);
  await expect(page.getByRole('button', { name: 'Watched (1)' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'The Matrix' })).toHaveCount(0);
});

test('a movie in theaters offers showtimes on its page', async ({ page, seedAuthenticatedSession }) => {
  await seedAuthenticatedSession();
  await page.clock.setFixedTime(new Date('2010-07-20T18:00:00Z'));
  await page.goto('/movies/27205');

  await page.getByRole('button', { name: 'Showtimes' }).click();
  await page.getByLabel('ZIP code').fill('66062');
  await page.getByRole('button', { name: 'Find theaters' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'AMC Test Town 12' })).toBeVisible();
  await expect(page.getByText('No overview yet.')).toHaveCount(0);
});

for (const path of ['/movies/not-a-movie', '/movies/999999']) {
  test(`${path} is not found`, async ({ page }) => {
    const response = await page.goto(path);

    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle('Page not found | moviecal');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  });
}
