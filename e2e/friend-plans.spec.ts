import type { BrowserContext, Page } from '@playwright/test';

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
import { expect, test } from './test-fixtures';

const PLAN = '11111111-1111-4111-8111-111111111111';
const PLAN_PATH = `/friends/plans/${PLAN}`;
const time = (id: string, startsAt: string) => ({
  bookingUrl: null, city: null, format: null, id, source: null, startsAt,
  theaterName: 'Malco Grill', ticketsUrl: null, timeZone: 'America/Chicago',
});
const FRIDAY = '22222222-2222-4222-8222-222222222222';
const SATURDAY = '33333333-3333-4333-8333-333333333333';
const [ANA, BEN] = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555'];

/** Ana started a plan and asked Ben, who hasn't answered. */
const createState = (): E2EFriendsState => ({
  circles: [{
    id: 'circle-1',
    invite: null,
    members: [
      { id: ANA, joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana', userId: E2E_USER.id },
      { id: BEN, joinedAt: '2026-12-28T00:00:00.000Z', name: 'Ben', userId: E2E_COLLABORATOR_USER.id },
    ],
    name: 'Film club',
  }],
  plans: [{
    circleId: 'circle-1',
    id: PLAN,
    movie: {
      id: 1, overview: null, posterPath: null, releaseDate: '2090-01-01', theaterStatus: 'upcoming',
      title: 'The Matrix', tmdbId: 603,
    },
    people: [ANA, BEN].map((memberId) => ({ answer: 'none', going: null, markedTimeIds: [], memberId })),
    pickedTimeId: null,
    startedBy: ANA,
    times: [time(FRIDAY, '2090-01-06T19:00'), time(SATURDAY, '2090-01-07T14:15')],
  }],
});

const seed = (
  context: BrowserContext, baseURL: string | undefined, state = createState(),
) => context.addCookies([{
  name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
}]);
/** Such as 2090-01-06, that many days from now. */
const dayAhead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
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

test('someone starts a plan from a movie’s page with a typed-in time', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession();
  await seed(context, baseURL, { circles: createState().circles });
  await context.addCookies([{
    name: E2E_WATCHLIST_COOKIE,
    value: serializeE2EWatchlistItems(Object.fromEntries([E2E_USER, E2E_COLLABORATOR_USER]
      .map(({ id }) => [getE2EPersonalWatchlistId(id), [createE2EWatchlistItem(603)]]))),
    url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/movies/603');
  await page.getByRole('button', { name: 'Plan a time' }).click();
  await expect(page.getByText('This movie doesn’t seem to be in theaters.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Ben/ })).toBeChecked();
  await page.getByRole('button', { name: 'Type in a time' }).click();
  await page.getByLabel('Date').fill(dayAhead(5));
  await page.getByLabel('Time', { exact: true }).fill('20:15');
  await page.getByLabel('Theater').fill('Malco Grill');
  await page.getByRole('button', { name: 'Add this time' }).click();
  expect(await fitsTheScreen(page)).toBe(true);
  await page.getByRole('button', { name: 'Ask about 1 time' }).click();

  await expect(page).toHaveURL(/\/friends\/plans\/[0-9a-f-]{36}\?notice=asked$/);
  await expect(page.getByText('You asked Ben')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy message' })).toBeFocused();
  await expect(page.getByRole('checkbox', { name: /8:15 PM.*Malco Grill/ })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/movies/603');
  await page.reload();
  await page.getByRole('link', { name: 'See the plan' }).click();
  await expect(page.getByText('Ben hasn’t answered yet.')).toBeVisible();
});

test('a friend adds a time from showtimes to a plan', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const state = createState();
  state.plans![0].movie = {
    ...state.plans![0].movie, releaseDate: dayAhead(-7), theaterStatus: 'playing',
  };
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ user: 'collaborator' });
  await seed(context, baseURL, state);

  await page.goto(PLAN_PATH);
  await page.getByRole('button', { name: 'Add times' }).click();
  await page.getByLabel('ZIP code').fill('66062');
  await page.getByRole('button', { name: 'Find theaters' }).click();
  await page.getByRole('group', { name: 'Day' }).getByRole('button').nth(3).click();
  await expect(page.getByRole('button', { name: /7:00 PM · Sold out/ })).toBeDisabled();
  await page.getByRole('button', { name: /1:15 PM at AMC Test Town 12/ }).click();
  await page.getByRole('button', { name: /3:35 PM at Malco Test Cinema Grill/ }).click();
  expect(await fitsTheScreen(page)).toBe(true);
  await page.getByRole('button', { name: 'Add 2 times' }).click();

  await expect(page.getByRole('checkbox', { name: /1:15 PM.*AMC Test Town 12/ })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /3:35 PM.*Malco Test Cinema Grill/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /API Cinéma/ })).toBeVisible();
  const { plan } = await (await page.request.get(`/api${PLAN_PATH}`)).json();
  expect(plan.times.map(({ bookingUrl, ticketsUrl }: Record<string, string>) => bookingUrl ?? ticketsUrl))
    .toEqual(expect.arrayContaining(['https://www.amctheatres.com/showtimes/101', 'https://go.api-cinema.com/c/test']));
});

test('someone in two circles sees which one each plan is with', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const state = createState();
  const [plan] = state.plans!;
  state.circles.push({
    id: 'circle-2',
    invite: null,
    members: state.circles[0].members.map((member) => ({
      ...member, id: `family-${member.name}`, joinedAt: '2026-12-29T00:00:00.000Z',
    })),
    name: 'Family',
  });
  // The same movie, a day earlier than the other plan's first time.
  state.plans!.push({
    ...plan,
    circleId: 'circle-2',
    id: '66666666-6666-4666-8666-666666666666',
    people: plan.people.map((each, index) => ({ ...each, memberId: `family-${['Ana', 'Ben'][index]}` })),
    startedBy: 'family-Ana',
    times: [time('77777777-7777-4777-8777-777777777777', '2090-01-05T19:00')],
  });
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ user: 'collaborator' });
  await seed(context, baseURL, state);

  await page.goto('/friends');
  const rows = page.getByRole('listitem').filter({ hasText: 'No answers yet' });
  await expect(rows).toHaveText([/New · Family · No answers yet/, /New · Film club · No answers yet/]);
  expect(await fitsTheScreen(page)).toBe(true);
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL('/friends/plans/66666666-6666-4666-8666-666666666666');

  // Opening one plan leaves the other new.
  await page.goto('/friends');
  await expect(rows).toHaveText([/^The Matrix.*Family · No answers yet/, /New · Film club · No answers yet/]);
  await expect(rows.first()).not.toContainText('New');
});

test('someone in two circles plans the same movie in the second one', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const state = createState();
  state.circles[0].members.push(
    { id: 'club-cat', joinedAt: '2026-12-28T01:00:00.000Z', name: 'Cat', userId: 'cat' },
  );
  const [mum, son, dad] = [
    '88888888-8888-4888-8888-888888888881', '88888888-8888-4888-8888-888888888882',
    '88888888-8888-4888-8888-888888888883',
  ];
  const joinedAt = '2026-12-29T00:00:00.000Z';
  state.circles.push({
    id: 'circle-2',
    invite: null,
    members: [
      { id: mum, joinedAt, name: 'Mum', userId: E2E_USER.id },
      { id: son, joinedAt, name: 'Son', userId: E2E_COLLABORATOR_USER.id },
      { id: dad, joinedAt, name: 'Dad', userId: 'dad' },
    ],
    name: 'Family',
  });
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession();
  await seed(context, baseURL, state);
  await context.addCookies([{
    name: E2E_WATCHLIST_COOKIE,
    value: serializeE2EWatchlistItems(Object.fromEntries([E2E_USER, E2E_COLLABORATOR_USER]
      .map(({ id }) => [getE2EPersonalWatchlistId(id), [createE2EWatchlistItem(603)]]))),
    url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/movies/603');
  const rowOf = (circle: string) => page.getByRole('listitem').filter({ hasText: circle });
  await expect(rowOf('Film club')).toContainText('Ben');
  await expect(rowOf('Film club').getByRole('link', { name: 'See the plan with Film club' }))
    .toHaveAttribute('href', PLAN_PATH);
  await expect(rowOf('Family')).toContainText('Son');
  await page.getByRole('button', { name: 'Plan a time with Family' }).click();
  await expect(page.getByRole('heading', { name: 'Plan a time with Family' })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(2);
  await expect(page.getByRole('checkbox', { name: 'Son' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Dad' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Type in a time' }).click();
  await page.getByLabel('Date').fill(dayAhead(5));
  await page.getByLabel('Theater').fill('Malco Grill');
  await page.getByRole('button', { name: 'Add this time' }).click();
  expect(await fitsTheScreen(page)).toBe(true);

  // The plan is made, but its answer never arrives, and nor does the look for it.
  let isLost = true;
  const madeIds: string[] = [];
  await page.route('**/api/friends/plans', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    madeIds.push(route.request().postDataJSON().id);
    if (!isLost) return route.fallback();
    await route.fetch();
    return route.abort();
  });
  await page.route('**/api/friends/plans/*', (route) => (isLost ? route.abort() : route.fallback()));
  await page.getByRole('button', { name: 'Ask about 1 time' }).click();
  await expect(page.getByText(/We couldn’t ask your friends/)).toBeVisible();
  isLost = false;
  await page.getByRole('button', { name: 'Ask about 1 time' }).click();

  await expect(page.getByText('You asked Son')).toBeVisible();
  await expect(page.getByText('With Family')).toBeVisible();
  expect(new Set(madeIds).size).toBe(1);
  const { plans } = await (await page.request.get('/api/friends/plans')).json();
  expect(plans.map(({ circle }: { circle: { name: string } }) => circle.name).sort())
    .toEqual(['Family', 'Film club']);
  await page.goto('/movies/603');
  await expect(page.getByRole('link', { name: /^See the plan with/ })).toHaveCount(2);
});
