import {
  E2E_COLLABORATOR_USER,
  E2E_FRIENDS_COOKIE,
  E2E_USER,
  E2E_WATCHLIST_COOKIE,
  createE2EWatchlistItem,
  getE2EPersonalWatchlistId,
  serializeE2EWatchlistItems,
} from '../src/lib/e2e/fixtures';
import type { E2EFriendsState } from '../src/lib/e2e/friends';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';
import { expect, test } from './test-fixtures';

const { INCEPTION, MATRIX } = TEST_TMDB_IDS;
const CIRCLE = '00000000-0000-4000-8000-000000000694';
const FRIDAY = '00000000-0000-4000-8000-000000000677';

test('movies in common show on both pages, and follow the lists that count', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const joinedAt = '2026-12-27T00:00:00.000Z';
  const state: E2EFriendsState = {
    circles: [{
      id: CIRCLE,
      invite: null,
      members: [
        { id: 'member-ana', joinedAt, name: 'Ana', userId: E2E_USER.id },
        { id: 'member-ben', joinedAt, name: 'Ben', userId: E2E_COLLABORATOR_USER.id },
      ],
      name: 'Film club',
    }],
  };
  // Ana and Ben both have The Matrix. Inception is on Ben's own list, and on one that Ana shares.
  const items = {
    [getE2EPersonalWatchlistId(E2E_USER.id)]: [createE2EWatchlistItem(MATRIX)],
    [getE2EPersonalWatchlistId(E2E_COLLABORATOR_USER.id)]: [
      createE2EWatchlistItem(MATRIX), createE2EWatchlistItem(INCEPTION),
    ],
    [FRIDAY]: [createE2EWatchlistItem(INCEPTION)],
  };
  const cookie = { httpOnly: true, sameSite: 'Lax' as const, url: baseURL };
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ sharedWatchlists: [{ id: FRIDAY, name: 'Friday' }] });
  await context.addCookies([
    { ...cookie, name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state) },
    { ...cookie, name: E2E_WATCHLIST_COOKIE, value: serializeE2EWatchlistItems(items) },
  ]);

  await page.goto('/friends');
  const rows = page.getByRole('listitem').filter({ hasText: 'want to see it' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('You and Ben want to see it');

  await page.getByRole('link', { name: 'The Matrix' }).click();
  await expect(page.getByRole('heading', { name: 'Friends who want to see it' })).toBeVisible();
  await expect(page.getByText('Ben', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Friends', exact: true }).last().click();
  await expect(page).toHaveURL('/friends');

  await page.getByRole('link', { name: 'Choose lists' }).click();
  const friday = page.getByRole('switch', { name: 'Friday' });
  await expect(friday).not.toBeChecked();
  const saved = page.waitForResponse('**/api/friends/circles/*/lists/*');
  await friday.click();
  expect((await saved).status()).toBe(204);
  await expect(friday).toBeChecked();
  expect(await page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ))).toBe(true);

  await page.goto('/friends');
  await expect(rows).toHaveCount(2);
  await expect(page.getByText('Which lists do you want to compare with your circle’s?')).toHaveCount(0);

  // Once Ben counts that list too, it is no news to either of them.
  const [chosen] = (await context.cookies()).filter(({ name }) => name === E2E_FRIENDS_COOKIE);
  const both: E2EFriendsState = JSON.parse(decodeURIComponent(chosen.value));
  both.counted!.push({ memberId: 'member-ben', watchlistId: FRIDAY });
  await context.addCookies([{ ...cookie, name: E2E_FRIENDS_COOKIE, value: JSON.stringify(both) }]);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await page.goto(`/movies/${INCEPTION}`);
  await expect(page.getByRole('heading', { name: 'Friends who want to see it' })).toBeVisible();
});
