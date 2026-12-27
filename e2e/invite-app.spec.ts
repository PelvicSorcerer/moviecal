import { createE2ESharedWatchlist, createE2EWatchlistInviteLink } from '../src/lib/e2e/fixtures';
import { expect, test } from './test-fixtures';

const TOKEN = 'made-up-token-for-tests';
const INVITE_PATH = `/watchlist/invite/${TOKEN}`;
const NOTE = 'Have the MovieCal app?';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

test('Apple can read which links open the app without signing in', async ({ request }) => {
  const response = await request.get('/.well-known/apple-app-site-association', { maxRedirects: 0 });

  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/json');
  expect((await response.json()).applinks.details).toHaveLength(1);
});

test('a computer gets no note about the app', async ({ page }) => {
  await page.goto(INVITE_PATH);
  await expect(page.getByRole('heading', { name: 'Sign in to moviecal' })).toBeVisible();
  await expect(page.getByText(NOTE)).toHaveCount(0);
});

test.describe('on an iPhone', () => {
  test.use({ userAgent: IPHONE, viewport: { width: 393, height: 852 } });

  test('signing in for an invite says how to open it in the app', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(INVITE_PATH);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await expect(page.getByText(NOTE)).toBeVisible();

    await page.getByRole('button', { name: 'Copy invite link' }).click();
    await expect(page.getByText('Link copied.')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`${new URL(page.url()).origin}${INVITE_PATH}`);

    await page.goto('/sign-in?next=/watchlist');
    await expect(page.getByRole('heading', { name: 'Sign in to moviecal' })).toBeVisible();
    await expect(page.getByText(NOTE)).toHaveCount(0);
  });

  test('a usable invite offers the app beside joining, and an unusable one does not', async ({
    page,
    seedAuthenticatedSession,
    switchAuthenticatedUser,
  }) => {
    const list = createE2ESharedWatchlist('Friday movie night', 0);

    await seedAuthenticatedSession({
      sharedState: {
        inviteLinks: [createE2EWatchlistInviteLink({ token: TOKEN, watchlistId: list.id })],
        memberships: [],
      },
      user: 'owner',
      watchlists: [list],
    });
    await switchAuthenticatedUser('collaborator');

    await page.goto('/watchlist/invite/not-a-real-invite-token');
    await expect(page.getByRole('heading', { name: 'This invite isn’t available' })).toBeVisible();
    await expect(page.getByText(NOTE)).toHaveCount(0);

    await page.goto(INVITE_PATH);
    await expect(page.getByText(NOTE)).toBeVisible();
    await page.getByRole('button', { name: 'Join Friday movie night' }).click();
    await expect(page).toHaveURL(`/watchlist/${list.id}`);
  });
});
