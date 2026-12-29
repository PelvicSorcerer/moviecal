import type { Page } from '@playwright/test';

import { E2E_COLLABORATOR_USER, E2E_FRIENDS_COOKIE, E2E_USER } from '../src/lib/e2e/fixtures';
import type { E2EFriendsState } from '../src/lib/e2e/friends';
import { hashWatchlistInviteToken } from '../src/lib/watchlist';
import { expect, test } from './test-fixtures';

const CIRCLE = '00000000-0000-4000-8000-000000000694';
const TOKEN = 'made-up-token-for-tests';
const INVITE_PATH = `/friends/join/${TOKEN}`;
const HEADING = 'You’re invited to a friends circle';
const UNAVAILABLE = 'This invite isn’t available';

const mainText = (page: Page) => page.locator('main').innerText();
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });

test('signed out, an invite offers signing in and leads back to it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const response = await page.goto(INVITE_PATH);

  expect(response?.status()).toBe(200);
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
  await expect(page).toHaveURL(INVITE_PATH);
  await expect(h1(page)).toHaveText(HEADING);
  await expect(page).toHaveTitle('Friends circle invite | moviecal');
  await expect(page.getByText('Movies you want to see that they do too', { exact: true })).toBeVisible();
  await expect(page.locator('main')).toContainText('plus any shared list you choose to compare');
  await expect(page.locator('body')).not.toContainText(TOKEN, { useInnerText: true });

  await page.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  const { origin } = new URL(page.url());
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}${INVITE_PATH}`);
  expect(requests.filter((url) => new URL(url).origin !== origin)).toEqual([]);

  await page.getByRole('main').getByRole('link', { name: 'Sign in' }).click();
  await page.getByLabel('Email').fill('friend@example.com');
  await page.getByLabel('Password', { exact: true }).fill('password123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(INVITE_PATH);
  await expect(h1(page)).toHaveText(UNAVAILABLE);
});

test('signed out, the page is the same for any link', async ({ page }) => {
  await page.goto(INVITE_PATH);
  const text = await mainText(page);

  for (const token of ['another-made-up-token', 'short']) {
    await page.goto(`/friends/join/${token}`);
    expect(await mainText(page)).toBe(text);
  }
});

test('someone signed in can join on a phone, and only by pressing Join', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const state: E2EFriendsState = {
    circles: [{
      id: CIRCLE,
      invite: {
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        tokenHash: hashWatchlistInviteToken(TOKEN),
      },
      members: [
        { id: 'member-ana', joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana', userId: E2E_USER.id },
      ],
      name: 'Film club',
    }],
  };
  await page.setViewportSize({ width: 320, height: 700 });
  await seedAuthenticatedSession({ user: 'collaborator' });
  await context.addCookies([{
    name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/friends/join/another-made-up-token');
  await expect(h1(page)).toHaveText(UNAVAILABLE);

  await page.goto(INVITE_PATH);
  await expect(h1(page)).toHaveText('Join Film club?');
  await expect(page.getByText('Ana uses it to find movies you both want to see.')).toBeVisible();
  await expect(page).toHaveTitle('Friends circle invite | moviecal');
  await expect(page.locator('body')).not.toContainText(TOKEN, { useInnerText: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.goto('/friends');
  await expect(page.getByRole('button', { name: 'Start circle' })).toBeVisible();

  await page.goto(INVITE_PATH);
  await page.getByLabel('Your name').fill('Ben');
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect(page).toHaveURL(`/friends/circles/${CIRCLE}`);
  await expect(h1(page)).toHaveText('Film club');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText('In charge');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText('You');

  await page.goto(INVITE_PATH);
  await expect(page).toHaveURL(`/friends/circles/${CIRCLE}`);
});

test('someone in a circle can start a second one and join a third from a link', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const FAMILY = '00000000-0000-4000-8000-000000000695';
  const FRIDAY = '00000000-0000-4000-8000-000000000001';
  const joinedAt = '2026-12-27T00:00:00.000Z';
  const state: E2EFriendsState = {
    circles: [{
      id: FAMILY,
      invite: null,
      members: [{ id: 'family-ben', joinedAt, name: 'Son', userId: E2E_USER.id }],
      name: 'Family',
    }, {
      id: CIRCLE,
      invite: {
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        tokenHash: hashWatchlistInviteToken(TOKEN),
      },
      members: [{ id: 'club-ana', joinedAt, name: 'Ana', userId: E2E_COLLABORATOR_USER.id }],
      name: 'Film club',
    }],
    counted: [{ memberId: 'family-ben', watchlistId: FRIDAY }],
  };
  const readState = async (): Promise<E2EFriendsState> => {
    const [{ value }] = (await context.cookies()).filter(({ name }) => name === E2E_FRIENDS_COOKIE);

    return JSON.parse(decodeURIComponent(value));
  };
  await page.setViewportSize({ width: 320, height: 700 });
  await seedAuthenticatedSession({ sharedWatchlists: [{ id: FRIDAY, name: 'Friday' }] });
  await context.addCookies([{
    name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/friends');
  await page.getByRole('button', { name: 'Start or join another circle' }).click();
  await expect(page.getByText(/invite link, and open it to join/)).toBeVisible();
  await expect(page.getByLabel('Circle’s name')).toBeFocused();
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await page.getByLabel('Circle’s name').fill('Work');
  await page.getByLabel('Your name').fill('Benjamin');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: 'Start circle' }).click();
  await expect(page.getByText('You started Work.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Work', exact: true })).toBeVisible();

  await page.goto(INVITE_PATH);
  await expect(h1(page)).toHaveText('Join Film club?');
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await page.getByLabel('Your name').fill('Ben');
  await page.getByRole('button', { name: 'Join circle' }).click();
  await expect(page).toHaveURL(`/friends/circles/${CIRCLE}`);
  await expect(page.getByRole('switch', { name: 'Friday' })).not.toBeChecked();

  await page.getByRole('main').getByRole('link', { name: 'Friends' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: /^(Family|Work|Film club)/ }))
    .toHaveText([/^Family/, /^Work/, /^Film club/]);
  const after = await readState();
  expect(after.circles.find(({ id }) => id === FAMILY)).toEqual(state.circles[0]);
  expect(after.counted).toEqual(state.counted);
});
