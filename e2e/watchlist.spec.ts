import { chooseFromMenu } from './menus';
import { expect, test } from './test-fixtures';
import {
  createE2ESharedWatchlist,
  createE2EWatchlistMember,
  createE2EWatchlistInviteLink,
  E2E_PERSONAL_WATCHLIST_ID,
} from '../src/lib/e2e/fixtures';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';

// The test movies are old, and the default sort leaves old movies out.
const PERSONAL_LIST_PATH = `/watchlist/${E2E_PERSONAL_WATCHLIST_ID}?sort=title`;

test.describe('full-stack watchlist persistence', () => {
  test('seeded state survives add, remove, and reload through the app backend path', async ({
    page,
    getPersonalWatchlistViaApi,
    seedAuthenticatedSession,
    stubMovieSearch,
  }) => {
    await seedAuthenticatedSession([TEST_TMDB_IDS.INCEPTION]);
    await page.goto(PERSONAL_LIST_PATH);

    await expect(page.getByRole('heading', { name: 'Inception' })).toBeVisible();
    await expect(
      (await getPersonalWatchlistViaApi()).items.map((item) => item.movie.tmdbId),
    ).toEqual([TEST_TMDB_IDS.INCEPTION]);

    await stubMovieSearch([TEST_TMDB_IDS.MATRIX]);
    await page.goto('/search');
    await page.getByRole('searchbox', { name: 'Search for a movie' }).fill('matrix');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('button', { name: 'Add to My watchlist' }).click();

    await expect(page.getByText('On My watchlist', { exact: true })).toBeVisible();
    await expect(
      (await getPersonalWatchlistViaApi()).items.map((item) => item.movie.tmdbId).sort(),
    ).toEqual([TEST_TMDB_IDS.INCEPTION, TEST_TMDB_IDS.MATRIX].sort());

    await page.goto(PERSONAL_LIST_PATH);
    await page.reload();

    await expect(page.getByRole('heading', { name: 'Inception' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The Matrix' })).toBeVisible();

    await page
      .getByRole('listitem')
      .filter({ hasText: 'Inception' })
      .getByRole('button', { name: 'Remove' })
      .click();

    await expect(
      page.getByText('Removed Inception from My watchlist.'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Inception' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'The Matrix' })).toBeVisible();

    await page.reload();

    await expect(page.getByRole('heading', { name: 'Inception' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'The Matrix' })).toBeVisible();
    await expect(
      (await getPersonalWatchlistViaApi()).items.map((item) => item.movie.tmdbId),
    ).toEqual([TEST_TMDB_IDS.MATRIX]);
  });
});

test('seeded watchlist fixtures can be removed deterministically', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession([603]);
  await page.goto(PERSONAL_LIST_PATH);

  await expect(page.getByRole('heading', { name: 'The Matrix' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();

  await expect(
    page.getByText('Removed The Matrix from My watchlist.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This watchlist is empty' })).toBeVisible();
});

test('authorized users can open a shared watchlist detail page and only see that target', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession({
    personalTmdbIds: [603],
    sharedWatchlists: [
      {
        id: 'e2e-shared-watchlist-1',
        name: 'Friday movie night',
        tmdbIds: [27205],
      },
    ],
  });
  await page.goto('/watchlist/e2e-shared-watchlist-1?sort=title');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Friday movie night' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inception' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The Matrix' })).toHaveCount(0);
});

test('a list opened from the index can be sorted and filtered, and stays that way', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 382, height: 844 });
  await seedAuthenticatedSession({
    personalTmdbIds: [603],
    sharedWatchlists: [
      { id: 'e2e-shared-watchlist-1', name: 'Friday movie night', tmdbIds: [603, 27205] },
    ],
  });
  await page.goto('/watchlist');

  await expect(page.getByRole('listitem').filter({ hasText: 'My watchlist' })).toContainText('1 to watch');
  await expect(page.getByRole('listitem').filter({ hasText: 'Friday' })).toContainText('2 to watch');
  await expect(page.getByText('The Matrix')).toHaveCount(0);
  await page.getByRole('link', { name: 'Friday movie night' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friday movie night' }))
    .toBeVisible({ timeout: 20_000 });

  const titles = page.getByRole('heading', { level: 3 });
  await expect(page.getByLabel('Sort movies')).toHaveValue('release-soonest');
  // Inception is playing, whatever its age.
  await expect(titles).toHaveText(['Inception', 'Left theaters']);
  await expect(page.getByRole('list', { name: 'Left theaters' }).getByRole('heading'))
    .toHaveText(['The Matrix']);
  await page.getByLabel('Sort movies').selectOption('added-newest');
  await expect(page).toHaveURL('/watchlist/e2e-shared-watchlist-1?sort=added-newest');
  await page.reload();
  await expect(page.getByLabel('Sort movies')).toHaveValue('added-newest');
  await expect(titles).toHaveCount(2);
  await page.getByLabel('Sort movies').selectOption('release-soonest');
  await expect(page).toHaveURL('/watchlist/e2e-shared-watchlist-1');
  await expect(titles).toHaveText(['Inception', 'Left theaters']);
  await page.getByLabel('Sort movies').selectOption('title');
  await page.getByLabel('Filter movies').selectOption('released');
  await expect(page).toHaveURL('/watchlist/e2e-shared-watchlist-1?sort=title&filter=released');
  await page.reload();
  await expect(page.getByLabel('Sort movies')).toHaveValue('title');
  await expect(page.getByLabel('Filter movies')).toHaveValue('released');
  await expect(titles).toHaveText(['Inception', 'The Matrix']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);

  await page.getByLabel('Filter movies').selectOption('upcoming');
  await expect(page.getByRole('heading', { name: 'No movies match this filter' })).toBeVisible();
});

test('removing a movie from one watchlist target does not remove it from another target', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession({
    personalTmdbIds: [603],
    sharedWatchlists: [
      {
        id: 'e2e-shared-watchlist-1',
        name: 'Friday movie night',
        tmdbIds: [603],
      },
    ],
  });
  await page.goto('/watchlist/e2e-shared-watchlist-1?sort=title');
  await page.getByRole('button', { name: 'Remove' }).click();

  await expect(
    page.getByText('Removed The Matrix from Friday movie night.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This watchlist is empty' })).toBeVisible();

  await page.goto(PERSONAL_LIST_PATH);
  await expect(page.getByRole('heading', { name: 'The Matrix' })).toBeVisible();
});

test('read-only shared memberships hide mutation affordances on the detail page', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Curated picks', 0, false);

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [
        createE2EWatchlistMember({
          userId: 'e2e-collaborator-user',
          watchlistId: sharedWatchlist.id,
        }),
      ],
    },
    user: 'collaborator',
    watchlists: [
      {
        canEdit: true,
        id: 'e2e-personal-watchlist-e2e-user',
        kind: 'personal',
        name: 'Owner watchlist',
        ownerUserId: 'e2e-user',
      },
      {
        ...sharedWatchlist,
      },
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await expect(page.getByText('View only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete watchlist' })).toHaveCount(0);
});

test('canceling a shared watchlist deletion leaves it fully intact', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedWatchlists: [
      {
        id: sharedWatchlist.id,
        name: sharedWatchlist.name,
        tmdbIds: [TEST_TMDB_IDS.INCEPTION],
      },
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await page.getByRole('button', { name: 'Delete watchlist' }).click();
  await expect(
    page.getByText('Permanently delete "Friday movie night"?'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByRole('button', { name: 'Delete watchlist' })).toBeVisible();
  await expect(page).toHaveURL(`/watchlist/${sharedWatchlist.id}`);

  await page.reload();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Friday movie night' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inception' })).toBeVisible();
});

test('owners can confirm permanent deletion of a shared watchlist', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedWatchlists: [
      {
        id: sharedWatchlist.id,
        name: sharedWatchlist.name,
        tmdbIds: [TEST_TMDB_IDS.INCEPTION],
      },
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await page.getByRole('button', { name: 'Delete watchlist' }).click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();

  await expect(page).toHaveURL('/watchlist');

  const response = await page.request.get(`/watchlist/${sharedWatchlist.id}`);

  expect(response.status()).toBe(404);
});

test('authenticated users can create a shared watchlist from the overview', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession();
  await page.goto('/watchlist');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watchlists');
  await page.getByLabel('New shared list').fill('Friday movie night');
  await page.getByRole('button', { name: 'Create list' }).click();

  await expect(
    page.getByText('Created Friday movie night.'),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Friday movie night' }),
  ).toHaveAttribute('href', /^\/watchlist\/.+/);
});

test('invite links can be accepted by another signed-in user', async ({
  page,
  seedAuthenticatedSession,
  switchAuthenticatedUser,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [
        createE2EWatchlistInviteLink({
          token: 'secret-invite-token',
          watchlistId: sharedWatchlist.id,
        }),
      ],
      memberships: [],
    },
    user: 'owner',
    watchlists: [
      {
        id: `e2e-personal-watchlist-e2e-user`,
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'e2e-user',
      },
      sharedWatchlist,
    ],
  });
  await switchAuthenticatedUser('collaborator');
  await page.goto('/watchlist/invite/secret-invite-token');

  await expect(
    page.getByRole('heading', { name: 'Friday movie night' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Join Friday movie night' }).click();

  await expect(page).toHaveURL(`/watchlist/${sharedWatchlist.id}`);
  await expect(
    page.getByRole('heading', { name: 'Membership' }),
  ).toBeVisible();
});

test('the secret invite page is uncacheable and never leaks its URL', async ({
  page,
  seedAuthenticatedSession,
  switchAuthenticatedUser,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);
  const token = 'private-invite-token-0123456789';

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [
        createE2EWatchlistInviteLink({ token, watchlistId: sharedWatchlist.id }),
      ],
      memberships: [],
    },
    user: 'owner',
    watchlists: [
      {
        id: `e2e-personal-watchlist-e2e-user`,
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'e2e-user',
      },
      sharedWatchlist,
    ],
  });
  await switchAuthenticatedUser('collaborator');

  const requests: Promise<{ referer: string | undefined; url: string }>[] = [];
  page.on('request', (request) => {
    requests.push(
      request.allHeaders()
        .then((headers) => ({ referer: headers.referer, url: request.url() }))
        .catch(() => ({ referer: undefined, url: request.url() })),
    );
  });

  const response = await page.goto(`/watchlist/invite/${token}`);

  // `next dev` forces `no-cache, must-revalidate` on every page. A production
  // server keeps the middleware's `private, no-store, max-age=0`.
  expect(response?.headers()['cache-control']).toMatch(/no-store|^no-cache, must-revalidate$/);
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');

  await page.getByRole('button', { name: 'Join Friday movie night' }).click();
  await expect(page).toHaveURL(`/watchlist/${sharedWatchlist.id}`);

  const appOrigin = new URL(page.url()).origin;
  const seen = await Promise.all(requests);

  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter(({ url }) => !url.startsWith(`${appOrigin}/`) && !url.startsWith('data:')))
    .toEqual([]);
  expect(seen.filter(({ referer }) => referer?.includes(token))).toEqual([]);
});

test('owners can inspect and remove shared watchlist members', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [
        createE2EWatchlistMember({
          userId: 'e2e-collaborator-user',
          watchlistId: sharedWatchlist.id,
        }),
      ],
    },
    user: 'owner',
    watchlists: [
      {
        id: `e2e-personal-watchlist-e2e-user`,
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'e2e-user',
      },
      sharedWatchlist,
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await expect(page.getByText('friend@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Remove access' }).click();
  await page.getByRole('button', { name: 'Confirm removal' }).click();

  await expect(
    page.getByText('Removed friend@example.com from Friday movie night.'),
  ).toBeVisible();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'friend@example.com' }),
  ).toHaveCount(0);
});

test('editors can leave a shared watchlist and lose access', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [
        createE2EWatchlistMember({
          userId: 'e2e-collaborator-user',
          watchlistId: sharedWatchlist.id,
        }),
      ],
    },
    user: 'collaborator',
    watchlists: [
      {
        id: 'e2e-personal-watchlist-e2e-user',
        kind: 'personal',
        name: 'Owner watchlist',
        ownerUserId: 'e2e-user',
      },
      sharedWatchlist,
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await page.getByRole('button', { name: 'Leave watchlist' }).click();
  await page.getByRole('button', { name: 'Confirm leave' }).click();

  await expect(page).toHaveURL('/watchlist');

  const response = await page.goto(`/watchlist/${sharedWatchlist.id}`);

  expect(response?.status()).toBe(404);
});

test('owners cannot leave their own shared watchlist', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedState: { inviteLinks: [], memberships: [] },
    user: 'owner',
    watchlists: [
      {
        id: 'e2e-personal-watchlist-e2e-user',
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'e2e-user',
      },
      sharedWatchlist,
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await expect(page.getByRole('button', { name: 'Leave watchlist' })).toHaveCount(0);

  const status = await page.evaluate(async (watchlistId) => {
    const response = await fetch(`/api/watchlist/shared/${watchlistId}/membership`, {
      method: 'DELETE',
    });

    return response.status;
  }, sharedWatchlist.id);

  expect(status).toBe(403);
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Friday movie night' }),
  ).toBeVisible();
});

test('an accepted editor can rename the shared watchlist and the owner sees it after reload', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [
        createE2EWatchlistMember({
          userId: 'e2e-collaborator-user',
          watchlistId: sharedWatchlist.id,
        }),
      ],
    },
    user: 'collaborator',
    watchlists: [
      {
        canEdit: true,
        id: 'e2e-personal-watchlist-e2e-collaborator-user',
        kind: 'personal',
        name: 'Owner watchlist',
        ownerUserId: 'e2e-collaborator-user',
      },
      sharedWatchlist,
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await chooseFromMenu(page, 'Rename', page.getByRole('button', { name: 'More' }));
  await page.getByLabel('List name').fill('Saturday movie night');
  await page.getByRole('button', { name: 'Save name' }).click();

  await expect(
    page.getByText('Renamed watchlist to Saturday movie night.'),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Saturday movie night' }),
  ).toBeVisible();

  await page.reload();

  await expect(
    page.getByRole('heading', { level: 1, name: 'Saturday movie night' }),
  ).toBeVisible();
});

test('a blank rename is rejected and leaves the shared watchlist name unchanged', async ({
  page,
  seedAuthenticatedSession,
}) => {
  const sharedWatchlist = createE2ESharedWatchlist('Friday movie night', 0);

  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [],
    },
    user: 'owner',
    watchlists: [
      {
        id: 'e2e-personal-watchlist-e2e-user',
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'e2e-user',
      },
      sharedWatchlist,
    ],
  });
  await page.goto(`/watchlist/${sharedWatchlist.id}`);

  await chooseFromMenu(page, 'Rename', page.getByRole('button', { name: 'More' }));
  await page.getByLabel('List name').fill('   ');
  await page.getByRole('button', { name: 'Save name' }).click();

  await expect(page.getByText('Enter a name of up to 80 characters.')).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Friday movie night' }),
  ).toBeVisible();
});

test('authenticated users can open calendar settings', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession();
  await page.goto('/settings/calendar');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Calendar', exact: true }),
  ).toBeVisible();
});
