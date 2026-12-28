import type { BrowserContext, Page } from '@playwright/test';

import { E2E_COLLABORATOR_USER, E2E_FRIENDS_COOKIE, E2E_USER } from '../src/lib/e2e/fixtures';
import type { E2EFriendsState } from '../src/lib/e2e/friends';
import { expect, test } from './test-fixtures';

const PLAN = '11111111-1111-4111-8111-111111111111';
const PLAN_PATH = `/friends/plans/${PLAN}`;
const time = (id: string, startsAt: string) => ({
  bookingUrl: null, city: null, format: null, id, source: null, startsAt,
  theaterName: 'Malco Grill', ticketsUrl: null, timeZone: 'America/Chicago',
});
const FRIDAY = '22222222-2222-4222-8222-222222222222';
const SATURDAY = '33333333-3333-4333-8333-333333333333';

/** Ana started a plan and asked Ben, who hasn't answered. */
const createState = (): E2EFriendsState => ({
  circles: [{
    id: 'circle-1',
    invite: null,
    members: [
      { id: 'ana', joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana', userId: E2E_USER.id },
      { id: 'ben', joinedAt: '2026-12-28T00:00:00.000Z', name: 'Ben', userId: E2E_COLLABORATOR_USER.id },
    ],
    name: 'Film club',
  }],
  plans: [{
    id: PLAN,
    movie: { id: 1, overview: null, posterPath: null, releaseDate: '2090-01-01', title: 'The Matrix', tmdbId: 603 },
    people: ['ana', 'ben'].map((memberId) => ({ answer: 'none', going: null, markedTimeIds: [], memberId })),
    pickedTimeId: null,
    startedBy: 'ana',
    times: [time(FRIDAY, '2090-01-06T19:00'), time(SATURDAY, '2090-01-07T14:15')],
  }],
});

const seed = (context: BrowserContext, baseURL: string | undefined) => context.addCookies([{
  name: E2E_FRIENDS_COOKIE, value: JSON.stringify(createState()), url: baseURL, httpOnly: true, sameSite: 'Lax',
}]);
/** Presses something, and waits until the answer is kept. */
const saveBy = (page: Page, press: () => Promise<void>) =>
  Promise.all([page.waitForResponse((response) => response.request().method() === 'PUT'), press()]);
const fitsTheScreen = (page: Page) => page.evaluate(() => (
  document.documentElement.scrollWidth <= document.documentElement.clientWidth
));

test('friends answer a plan, and whoever started it picks, changes and cancels', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ user: 'collaborator' });
  await seed(context, baseURL);

  await page.goto('/friends');
  await expect(page.getByText('New · No answers yet')).toBeVisible();
  await page.getByRole('link', { name: 'The Matrix' }).click();
  await expect(page).toHaveURL(PLAN_PATH);
  await saveBy(page, () => page.getByRole('checkbox', { name: /7:00 PM/ }).check());
  await expect(page.getByText('Marked by you')).toBeVisible();
  await saveBy(page, () => page.getByRole('button', { name: 'Not this time' }).click());
  await expect(page.getByText('You said not this time.')).toBeVisible();
  await saveBy(page, () => page.getByRole('checkbox', { name: /2:15 PM/ }).check());
  await expect(page.getByRole('button', { name: 'Pick the time' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: /2:15 PM/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /7:00 PM/ })).not.toBeChecked();
  expect(await fitsTheScreen(page)).toBe(true);
  await page.goto('/friends');
  await expect(page.getByText('No answers yet')).toBeVisible();
  await expect(page.getByText('New · No answers yet')).toHaveCount(0);

  await seedAuthenticatedSession();
  await page.goto(PLAN_PATH);
  await expect(page.getByText('Ben marked times.')).toBeVisible();
  await page.getByRole('button', { name: 'Pick the time' }).click();
  await page.getByRole('radio', { name: /2:15 PM/ }).check();
  await expect(page.getByText('Ben would be going.')).toBeVisible();
  await page.getByRole('button', { name: 'Pick this time' }).click();
  await expect(page.getByRole('button', { name: 'Copy message' })).toBeFocused();
  await expect(page.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText('Going');
  await page.getByRole('button', { name: 'I’m going' }).click();
  await expect(page.getByRole('button', { name: 'I can’t make it' })).toBeEnabled();
  expect(await fitsTheScreen(page)).toBe(true);

  await page.getByRole('button', { name: 'Change the time' }).click();
  await page.getByRole('radio', { name: /7:00 PM/ }).check();
  await expect(page.getByText('You and Ben would no longer be going.')).toBeVisible();
  await page.getByRole('button', { name: 'Change to this time' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText('Not going');

  await page.getByRole('button', { name: 'Cancel the plan' }).click();
  await expect(page.getByRole('button', { name: 'Keep plan' })).toBeFocused();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText('The plan was cancelled')).toBeVisible();
  await page.getByRole('link', { name: 'Friends' }).last().click();
  await expect(page.getByRole('link', { name: 'Film club' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'The Matrix' })).toHaveCount(0);
});

test('someone who was asked can drop out and join, but not run the plan', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession({ user: 'collaborator' });
  await seed(context, baseURL);
  const routes = `/api${PLAN_PATH}`;
  expect((await page.request.put(`${routes}/pick`, { data: { timeId: FRIDAY } })).status()).toBe(403);
  expect((await page.request.delete(routes)).status()).toBe(403);
  await seedAuthenticatedSession();
  expect((await page.request.put(`${routes}/pick`, { data: { timeId: FRIDAY } })).ok()).toBe(true);

  await seedAuthenticatedSession({ user: 'collaborator' });
  await page.goto(PLAN_PATH);
  await page.getByRole('button', { name: 'I’m going' }).click();
  await expect(page.getByRole('heading', { name: 'You’re going' })).toBeVisible();
  await page.getByRole('button', { name: 'I can’t make it' }).click();
  await expect(page.getByRole('button', { name: 'I’m going' })).toBeEnabled();
  await page.goto('/friends/plans/unknown');
  await expect(page.getByText('This plan isn’t available')).toBeVisible();
});
