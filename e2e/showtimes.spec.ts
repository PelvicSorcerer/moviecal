import {
  createE2EWatchlistItem, E2E_PERSONAL_WATCHLIST_ID, E2E_WATCHLIST_COOKIE, serializeE2EWatchlistItems,
} from '../src/lib/e2e/fixtures';
import { expect, test } from './test-fixtures';

test('a movie in theaters shows nearby times that link to booking', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession({ personalTmdbIds: [603, 27205] });
  // Inception has just come out; The Matrix left theaters years ago.
  await page.clock.setFixedTime(new Date('2010-07-20T18:00:00Z'));
  await page.goto('/watchlist/e2e-personal-watchlist?sort=title');

  const inception = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Inception' }),
  });
  await expect(page.getByRole('button', { name: 'Showtimes' })).toHaveCount(1);
  await inception.getByRole('button', { name: 'Showtimes' }).click();
  await inception.getByLabel('ZIP code').fill('00000');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  await expect(inception.getByText('We couldn’t find ZIP code 00000.')).toBeVisible();

  await inception.getByRole('button', { name: 'Use another ZIP' }).click();
  await inception.getByLabel('ZIP code').fill('66062');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  // The link is only checked, so AMC is never loaded.
  await expect(inception.getByRole('link', { name: '1:15 PM (Inception at AMC Test Town 12' }))
    .toHaveAttribute('href', 'https://www.amctheatres.com/showtimes/101');
  await expect(inception.getByRole('link', { name: 'Get tickets at Malco Test Cinema Grill' }))
    .toHaveAttribute('href', 'https://go.api-cinema.com/c/test');

  // Nothing near this one, so the closest theater farther off is offered.
  await inception.getByRole('button', { name: 'Use another ZIP' }).click();
  await inception.getByLabel('ZIP code').fill('72712');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  await expect(inception.getByText('No showtimes found within 30 miles of 72712')).toBeVisible();
  await expect(inception.getByText('70.3 miles away')).toBeVisible();
  await inception.getByRole('button', { name: 'Use another ZIP' }).click();
  await inception.getByLabel('ZIP code').fill('66062');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  await expect(inception.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();

  await page.reload();
  await inception.getByRole('button', { name: 'Showtimes' }).click();
  await expect(inception.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();
  await inception.getByRole('button', { name: 'Hide showtimes' }).click();
  await expect(inception.getByRole('heading', { name: 'AMC Test Town 12' })).toHaveCount(0);
});

test('a home ZIP is where showtimes start, and looking elsewhere is one tap away', async ({
  context,
  page,
  seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ personalTmdbIds: [27205] });
  await page.clock.setFixedTime(new Date('2010-07-20T18:00:00Z'));

  await page.goto('/settings/account');
  await page.getByLabel('Home ZIP code').fill('72712');
  await page.getByLabel('Home ZIP code').press('Enter');
  await expect(page.getByText('72712 is your home ZIP.')).toBeVisible();

  const openShowtimes = async () => {
    await page.goto('/watchlist/e2e-personal-watchlist');
    await page.getByRole('button', { name: 'Showtimes' }).click();
  };
  const isHome = page.getByText('Near 72712, your home ZIP');

  await openShowtimes();
  await expect(isHome).toBeVisible();
  await page.getByRole('button', { name: 'Use another ZIP' }).press('Enter');
  await expect(page.getByLabel('ZIP code')).toBeFocused();
  await page.keyboard.type('38103');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Near 38103')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();
  expect(await page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ))).toBe(true);
  await openShowtimes();
  await expect(isHome).toBeVisible();

  // Memphis. The server really finds the closest ZIP code.
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 35.1495, longitude: -90.049 });
  await page.getByRole('button', { name: 'Use my current location' }).click();
  await expect(page.getByText(/^Near 38\d{3}$/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to 72712' }).click();
  await expect(isHome).toBeVisible();

  // Without the permission, a browser with nobody to ask refuses. It takes a new page,
  // because this one may keep the position it was given.
  await context.clearPermissions();
  await openShowtimes();
  await page.getByRole('button', { name: 'Use my current location' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('didn’t share your location');
  await expect(page.getByLabel('ZIP code')).toBeFocused();
  await page.getByLabel('ZIP code').fill('66062');
  await page.getByRole('button', { name: 'Find theaters' }).click();
  await expect(page.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();

  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Remove home ZIP' }).click();
  await expect(page.getByText('Your home ZIP was removed.')).toBeVisible();
  await openShowtimes();
  await expect(page.getByLabel('ZIP code')).toBeVisible();
});

test('with a home ZIP, a movie playing only elsewhere is looked up from its page', async ({
  baseURL,
  context,
  page,
  seedAuthenticatedSession,
}) => {
  const playing = (tmdbId: number, status: 'yes' | 'no') => {
    const item = createE2EWatchlistItem(tmdbId);

    return {
      ...item,
      movie: {
        ...item.movie, nearHome: { checkedOn: '2010-07-19', status }, theaterStatus: 'playing' as const,
      },
    };
  };
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession();
  await context.addCookies([{
    name: E2E_WATCHLIST_COOKIE,
    value: serializeE2EWatchlistItems({
      [E2E_PERSONAL_WATCHLIST_ID]: [playing(27205, 'yes'), playing(603, 'no')],
    }),
    url: baseURL!,
  }]);
  await page.clock.setFixedTime(new Date('2010-07-20T18:00:00Z'));
  const showtimes = page.getByRole('button', { name: 'Showtimes' });

  // Without a home ZIP code, both are offered.
  await page.goto('/watchlist/e2e-personal-watchlist');
  await expect(showtimes).toHaveCount(2);

  await page.goto('/settings/account');
  await page.getByLabel('Home ZIP code').fill('72712');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('72712 is your home ZIP.')).toBeVisible();

  await page.goto('/watchlist/e2e-personal-watchlist');
  await expect(showtimes).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ has: showtimes })).toContainText('Inception');
  await expect(page.getByText('Left theaters')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'No showtimes found nearby' })).toContainText('The Matrix');

  await page.getByRole('link', { name: 'The Matrix' }).click();
  await expect(page.getByText('No showtimes found near 72712')).toBeVisible();
  await expect(page.getByText('Last checked Jul 19, 2010. It is playing elsewhere in the US.')).toBeVisible();
  await page.getByRole('button', { name: 'Check showtimes' }).click();
  await expect(page.getByText('Near 72712, your home ZIP')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use my current location' })).toBeVisible();
  await page.getByRole('button', { name: 'Use another ZIP' }).click();
  await page.getByLabel('ZIP code').fill('66062');
  await page.getByRole('button', { name: 'Find theaters' }).click();
  await expect(page.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();

  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Remove home ZIP' }).click();
  await expect(page.getByText('Your home ZIP was removed.')).toBeVisible();
  await page.goto('/watchlist/e2e-personal-watchlist');
  await expect(showtimes).toHaveCount(2);
});
