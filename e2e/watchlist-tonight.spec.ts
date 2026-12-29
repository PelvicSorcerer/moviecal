import type { BrowserContext, Page } from '@playwright/test';

import {
  E2E_COLLABORATOR_USER,
  E2E_USER,
  E2E_USER_COOKIE,
  E2E_VOTES_COOKIE,
  E2E_WATCHLIST_COOKIE,
  createE2EWatchlistMember,
} from '../src/lib/e2e/fixtures';
import type { E2EVotesState } from '../src/lib/e2e/watchlist-votes';
import { chooseFromMenu, sortButton } from './menus';
import { expect, test } from './test-fixtures';

const LIST = '10000000-0000-4000-8000-00000000000a';
const LIST_PATH = `/watchlist/${LIST}`;
const [ANA, BEN] = ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002'];
const TITLES = ['Alpha', 'Bravo', 'Charlie'];

/** Three movies out for years, on a list that Ana shares with Ben. */
const state = (names: [string | null, string | null]): E2EVotesState => ({
  listId: LIST,
  people: [
    { id: ANA, name: names[0], userId: E2E_USER.id },
    { id: BEN, name: names[1], userId: E2E_COLLABORATOR_USER.id },
  ],
});
const items = TITLES.map((title, index) => ({
  addedAt: `2026-06-${10 + index}T00:00:00.000Z`,
  id: `item-${title.toLowerCase()}`,
  movie: { id: index + 1, releaseDate: '2001-05-04', title, tmdbId: index + 1 },
}));
const seed = (context: BrowserContext, url: string, votes: E2EVotesState | null) => context.addCookies([
  { name: E2E_WATCHLIST_COOKIE, url, value: JSON.stringify({ [LIST]: items }) },
  ...(votes ? [{ name: E2E_VOTES_COOKIE, url, value: JSON.stringify(votes) }] : []),
]);
const session = {
  sharedState: {
    inviteLinks: [],
    memberships: [createE2EWatchlistMember({ id: BEN, userId: E2E_COLLABORATOR_USER.id, watchlistId: LIST })],
  },
  sharedWatchlists: [{ id: LIST, name: 'Date night' }],
};

const heading = (page: Page, name: RegExp | string) => page.getByRole('heading', { level: 2, name });
const press = (page: Page, name: string) => page.getByRole('button', { exact: true, name }).click();
/** Presses the last thing before the page is closed, or another browser goes on, once it is saved. */
const pressAndSave = (page: Page, name: string, path: 'answers' | 'finish') => Promise.all([
  page.waitForResponse((response) => response.url().endsWith(`/${path}`)), press(page, name),
]);
const fitsTheScreen = (page: Page) => page.evaluate(() => (
  document.documentElement.scrollWidth <= document.documentElement.clientWidth
));

async function answer(page: Page, answers: string[]) {
  for (const [index, name] of answers.entries()) {
    await expect(heading(page, `${TITLES[index]} Movie ${index + 1} of 3`)).toBeVisible();
    await press(page, name);
  }
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 667 }]) {
  test(`two people vote on two devices at ${viewport.width} wide`, async ({
    baseURL, browser, context, page: ana, seedAuthenticatedSession,
  }) => {
    await ana.setViewportSize(viewport);
    await seedAuthenticatedSession(session);
    await seed(context, baseURL!, state([null, 'Ben']));
    const other = await browser.newContext({ baseURL, viewport });
    await other.addCookies((await context.cookies()).map((cookie) => (cookie.name === E2E_USER_COOKIE
      ? { ...cookie, value: JSON.stringify(E2E_COLLABORATOR_USER) } : cookie)));
    const ben = await other.newPage();
    /** The vote is kept in a cookie, so it is carried from one browser to the other. */
    const carry = async (from: BrowserContext, to: BrowserContext) => to.addCookies(
      (await from.cookies()).filter(({ name }) => name === E2E_VOTES_COOKIE));

    await ana.goto(LIST_PATH);
    // On one line, also on a phone. A long name of a sort may not fit there in every font.
    await chooseFromMenu(ana, 'Title: A–Z');
    const sort = (await sortButton(ana).boundingBox())!;
    expect((await ana.getByRole('link', { name: 'Pick for tonight' }).boundingBox())!.y).toBeCloseTo(sort.y, 0);
    await ana.getByRole('link', { name: /Pick for tonight/ }).click();
    await ana.getByLabel('Your name').fill('Ana');
    await press(ana, 'Continue');
    await expect(heading(ana, 'Who’s watching?')).toBeVisible();
    await expect(ana.getByRole('checkbox', { name: 'Ben' })).toBeChecked();
    await press(ana, 'Start');
    await answer(ana, ['Yes, tonight']);
    await pressAndSave(ana, 'I’d be fine with it', 'answers');
    await press(ana, 'Previous movie');
    await expect(ana.getByRole('button', { name: 'I’d be fine with it' })).toHaveAttribute('aria-pressed', 'true');
    // By keyboard. The heading of the next movie then has the focus.
    await ana.getByRole('button', { name: 'I’d be fine with it' }).focus();
    await ana.keyboard.press('Enter');
    await expect(heading(ana, /^Charlie/)).toBeFocused();
    expect(await fitsTheScreen(ana)).toBe(true);
    await expect(ana.getByRole('button', { name: 'Not tonight' })).toBeInViewport({ ratio: 1 });

    // Closing the page in the middle goes on at the same movie.
    await ana.reload();
    await expect(heading(ana, /^Charlie/)).toBeVisible();
    await pressAndSave(ana, 'Not tonight', 'finish');
    await expect(heading(ana, 'Waiting for Ben')).toBeVisible();
    await expect(ana.getByText('Best for tonight')).toHaveCount(0);

    await carry(context, other);
    await ben.goto(LIST_PATH);
    await ben.getByRole('link', { name: /Ana is waiting for you/ }).click();
    await answer(ben, ['Yes, tonight', 'Yes, tonight', 'Yes, tonight']);
    await expect(heading(ben, 'Best for tonight')).toBeVisible();

    // Without a reload.
    await carry(other, context);
    await expect(heading(ana, 'Best for tonight')).toBeVisible({ timeout: 15_000 });
    for (const page of [ana, ben]) {
      await expect(page.getByRole('radio')).toHaveCount(2);
      await expect(page.getByRole('radio', { name: 'Alpha You both said yes' })).toBeChecked();
      await expect(page.getByText('1 other movie didn’t suit everyone.')).toBeVisible();
    }
    await ana.getByRole('radio', { name: 'Bravo One yes, one fine with it' }).check();
    await press(ana, 'Watch this one');
    await expect(ana.getByRole('button', { name: 'Tonight’s pick' })).toBeVisible();
    expect(await fitsTheScreen(ana)).toBe(true);
    await ana.getByRole('link', { name: 'Back to the list' }).click();
    await expect(ana.getByRole('link', { name: /Tonight: Bravo You picked it/ })).toBeVisible();

    await carry(context, other);
    await ben.goto(LIST_PATH);
    await expect(ben.getByRole('link', { name: /Tonight: Bravo Picked by Ana/ })).toBeVisible();
    await other.close();
  });

  test(`two people pass one phone around at ${viewport.width} wide`, async ({
    baseURL, context, page, seedAuthenticatedSession,
  }) => {
    await page.setViewportSize(viewport);
    await seedAuthenticatedSession(session);
    await seed(context, baseURL!, state(['Ana', 'Ben']));
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') sent.push(new URL(request.url()).pathname.split('/').at(-1)!);
    });

    await page.goto(`${LIST_PATH}/tonight`);
    await page.getByRole('radio', { name: 'Pass one phone around' }).check();
    await press(page, 'Start');
    await expect(heading(page, 'Pass the phone to Ana')).toBeVisible();
    await press(page, 'I’m Ana');
    await answer(page, ['Not tonight', 'Yes, tonight', 'I’d be fine with it']);
    await expect(heading(page, 'Pass the phone to Ben')).toBeVisible();
    await press(page, 'I’m Ben');
    await answer(page, ['Yes, tonight']);
    await page.reload();
    await expect(heading(page, /^Bravo/)).toBeVisible();
    await press(page, 'I’d be fine with it');
    await press(page, 'Not tonight');
    await expect(page.getByRole('radio')).toHaveCount(1);
    await expect(page.getByRole('radio', { name: 'Bravo One yes, one fine with it' })).toBeChecked();
    expect(sent).toEqual(['one-phone-vote']);

    await press(page, 'Start over');
    await press(page, 'Yes, start over');
    await expect(heading(page, 'Who’s watching?')).toBeVisible();
    expect(await fitsTheScreen(page)).toBe(true);
  });
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 667 }]) {
  test(`two people vote, cross movies out and pick the one left at ${viewport.width} wide`, async ({
    baseURL, context, page, seedAuthenticatedSession,
  }) => {
    await page.setViewportSize(viewport);
    await seedAuthenticatedSession(session);
    await seed(context, baseURL!, state(['Ana', 'Ben']));
    const sent: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') sent.push(new URL(request.url()).pathname.split('/').at(-1)!);
    });
    const crossOut = (title: string) => page.getByRole('button', { name: `Cross out ${title}` });
    const whoseTurn = async () => (await heading(page, /cross one out/).textContent())!.split(',')[0];

    await page.goto(`${LIST_PATH}/tonight`);
    await page.getByRole('radio', { name: 'Pass one phone around' }).check();
    await press(page, 'Start');
    for (const name of ['Ana', 'Ben']) {
      await press(page, `I’m ${name}`);
      await answer(page, ['Yes, tonight', 'Yes, tonight', 'Yes, tonight']);
    }
    await page.getByRole('button', { name: /^Cross them out/ }).click();
    await expect(heading(page, /cross one out ?\. Left: Alpha, Bravo, and Charlie$/)).toBeFocused();
    const first = await whoseTurn();
    const second = first === 'Ana' ? 'Ben' : 'Ana';
    const secondsTurn = heading(page, new RegExp(`^${second}, cross one out ?\\. Left: Bravo and Charlie$`));
    expect(await fitsTheScreen(page)).toBe(true);
    await crossOut('Alpha').click();
    await expect(secondsTurn).toBeFocused();

    // By keyboard, with one taken back.
    await crossOut('Bravo').focus();
    await page.keyboard.press('Enter');
    await expect(heading(page, 'Charlie is the one left')).toBeFocused();
    await page.getByRole('button', { name: /^Undo/ }).focus();
    await page.keyboard.press('Enter');
    await expect(secondsTurn).toBeFocused();
    await crossOut('Charlie').focus();
    await page.keyboard.press('Space');
    await expect(heading(page, 'Bravo is the one left')).toBeFocused();
    await expect(page.getByRole('button', { name: 'Watch this one' })).toBeInViewport({ ratio: 1 });
    expect(await fitsTheScreen(page)).toBe(true);
    expect(sent).toEqual(['one-phone-vote']);

    await press(page, 'Watch this one');
    await expect(heading(page, 'Best for tonight')).toBeFocused();
    await expect(page.getByRole('radio', { name: /^Bravo/ })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Tonight’s pick' })).toBeVisible();
    expect(sent).toEqual(['one-phone-vote', 'pick']);
  });
}

test('a list with nobody else has no vote', async ({ baseURL, context, page, seedAuthenticatedSession }) => {
  await seedAuthenticatedSession({ sharedWatchlists: session.sharedWatchlists });
  await seed(context, baseURL!, null);
  await page.goto(LIST_PATH);
  await expect(page.getByRole('heading', { level: 3, name: 'Alpha' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Pick for tonight/ })).toHaveCount(0);
  await page.goto(`${LIST_PATH}/tonight`);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
