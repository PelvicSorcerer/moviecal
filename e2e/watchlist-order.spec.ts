import type { Locator, Page } from '@playwright/test';

import {
  createE2ESharedWatchlist,
  createE2EWatchlistMember,
  E2E_COLLABORATOR_USER,
  E2E_PERSONAL_WATCHLIST_ID,
  E2E_WATCHLIST_COOKIE,
} from '../src/lib/e2e/fixtures';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';
import { buildNormalizedMovieSummaries } from '../test/support/factories/movies';
import { chooseFromMenu, openMenu, sortButton } from './menus';
import { expect, test } from './test-fixtures';

const LIST_PATH = `/watchlist/${E2E_PERSONAL_WATCHLIST_ID}`;

/** Puts these movies on a list, oldest added first and soonest first. */
async function seedMovies(
  page: Page, baseURL: string, titles: string[], watchlistId = E2E_PERSONAL_WATCHLIST_ID,
) {
  const items = titles.map((title, index) => ({
    addedAt: `2026-06-${10 + index}T00:00:00.000Z`,
    id: `item-${title.toLowerCase()}`,
    movie: { id: index + 1, releaseDate: `2099-01-${10 + index}`, title, tmdbId: index + 1 },
  }));

  await page.context().addCookies([{
    name: E2E_WATCHLIST_COOKIE,
    url: baseURL,
    value: JSON.stringify({ [watchlistId]: items }),
  }]);
}

const rowTitles = (page: Page) => page.getByRole('list', { name: 'Movies in order' })
  .getByRole('listitem').locator('p:first-child, h4');
const movieTitles = (page: Page) => page.getByRole('main').getByRole('heading', { level: 3 });
const handleOf = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ hasText: title }).getByTestId('drag-handle');

/** Drags by the handle, letting go on the middle of another row. */
async function drag(page: Page, title: string, ontoTitle: string) {
  const from = (await handleOf(page, title).boundingBox())!;
  const onto = (await handleOf(page, ontoTitle).boundingBox())!;

  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, onto.y + onto.height / 2, { steps: 8 });
  await page.mouse.up();
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 382, height: 844 }]) {
  test(`a list is arranged by buttons and dragging at ${viewport.width} wide, and stays so`, async ({
    baseURL, page, seedAuthenticatedSession,
  }) => {
    await page.setViewportSize(viewport);
    await seedAuthenticatedSession();
    await seedMovies(page, baseURL!, ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    await page.goto(LIST_PATH);
    await expect(movieTitles(page)).toHaveText(['Alpha', 'Bravo', 'Charlie', 'Delta'], { timeout: 20_000 });

    await chooseFromMenu(page, 'Make custom order');
    await page.getByRole('button', { name: 'Start with all, soonest first' }).click();
    await expect(rowTitles(page)).toHaveText(['Alpha', 'Bravo', 'Charlie', 'Delta']);
    await page.getByRole('button', { name: 'Move Charlie to the top' }).click();
    const down = page.getByRole('button', { name: 'Move Alpha down' });
    await down.focus();
    await page.keyboard.press('Enter');
    await expect(rowTitles(page)).toHaveText(['Charlie', 'Bravo', 'Alpha', 'Delta']);
    await expect(down).toBeFocused();

    await drag(page, 'Delta', 'Charlie');
    await expect(rowTitles(page)).toHaveText(['Delta', 'Charlie', 'Bravo', 'Alpha']);
    await page.getByRole('button', { name: 'Move Alpha to Not placed yet' }).click();
    await drag(page, 'Delta', 'Alpha');
    await expect(rowTitles(page)).toHaveText(['Charlie', 'Bravo', 'Not placed yet', 'Alpha', 'Delta']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByText('Saving…')).toHaveCount(0);

    await page.reload();
    await expect(sortButton(page)).toHaveText(/Custom order$/);
    await expect(movieTitles(page)).toHaveText(['Charlie', 'Bravo', 'Not placed yet']);
    await expect(page.getByRole('list', { name: 'Not placed yet' }).getByRole('heading'))
      .toHaveText(['Alpha', 'Delta']);

    // Another sort is for this visit only.
    await chooseFromMenu(page, 'Release date: soonest first');
    await expect(page).toHaveURL(`${LIST_PATH}?sort=release-soonest`);
    await chooseFromMenu(page, 'Custom order');
    await expect(page).toHaveURL(LIST_PATH);

    await chooseFromMenu(page, 'Change order');
    await page.getByRole('button', { name: 'Clear custom order' }).click();
    await page.getByRole('button', { name: 'Clear custom order' }).click();
    await expect(sortButton(page)).toHaveText(/Release date: soonest first$/);
    await expect(movieTitles(page)).toHaveText(['Alpha', 'Bravo', 'Charlie', 'Delta']);
  });
}

test('people on a shared list keep their own order beside the list order', async ({
  baseURL, page, seedAuthenticatedSession, switchAuthenticatedUser,
}) => {
  const list = createE2ESharedWatchlist('Movie night');
  const path = `/watchlist/${list.id}`;
  const sort = sortButton(page);
  const arrangeFor = async (who: 'Everyone on the list' | 'Just me', title: string, action: string) => {
    await chooseFromMenu(page, action);
    await expect(page.getByRole('heading', { name: 'Who is this order for?' })).toBeFocused();
    // With the keyboard alone.
    const answer = page.getByRole('button', { name: who });
    for (let presses = 0; presses < (who === 'Just me' ? 2 : 1); presses += 1) await page.keyboard.press('Tab');
    await expect(answer).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: `Move ${title} to the top` }).press('Enter');
    await expect(page.getByText('Saving…')).toHaveCount(0);
    await page.getByRole('button', { name: 'Done' }).press('Enter');
  };

  /** The orders that exist, as the menu lists them. */
  const offered = async () => {
    const menu = await openMenu(page);
    const orders = await menu.getByRole('group', { name: 'Orders' }).getByRole('menuitemradio').allTextContents();
    await page.keyboard.press('Escape');
    await expect(sort).toBeFocused();
    return orders;
  };

  await page.setViewportSize({ width: 382, height: 844 });
  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [createE2EWatchlistMember({ userId: E2E_COLLABORATOR_USER.id, watchlistId: list.id })],
    },
    watchlists: [list],
  });
  await seedMovies(page, baseURL!, ['Alpha', 'Bravo', 'Charlie'], list.id);
  await page.goto(path);
  await arrangeFor('Just me', 'Charlie', 'Make an order…');

  await page.reload();
  await expect(sort).toHaveText(/My order$/, { timeout: 20_000 });
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);
  expect(await offered()).toEqual(['✓My order Only you see it']);

  // The other person sees no sign of it, and then makes one too.
  await switchAuthenticatedUser('collaborator');
  await page.goto(`${path}?sort=own`);
  await expect(sort).toHaveText(/Release date: soonest first$/, { timeout: 20_000 });
  await expect(page).toHaveURL(path);
  expect(await offered()).toEqual([]);
  await expect(movieTitles(page)).toHaveText(['Alpha', 'Bravo', 'Charlie']);
  await arrangeFor('Just me', 'Bravo', 'Make an order…');
  await chooseFromMenu(page, 'Everyone’s order');
  expect(await offered()).toEqual(['My order Only you see it', '✓Everyone’s order Made from 2 of 2 people’s orders']);
  await expect(movieTitles(page)).toHaveText(['Bravo', 'Charlie', 'Not placed yet']);

  await arrangeFor('Everyone on the list', 'Alpha', 'Change order…');
  await expect(sort).toHaveText(/List order$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await switchAuthenticatedUser('owner');
  await page.goto(path);
  await expect(sort).toHaveText(/List order$/, { timeout: 20_000 });
  await expect(movieTitles(page)).toHaveText(['Alpha', 'Not placed yet']);
  await chooseFromMenu(page, 'My order');
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);

  await chooseFromMenu(page, 'Change order');
  await page.getByRole('button', { name: 'Clear my order' }).click();
  await page.getByRole('button', { name: 'Clear my order' }).click();
  await expect(sort).toHaveText(/List order$/);
  // Everyone’s order goes once the page has read the list again.
  await expect.poll(offered).toEqual(['✓List order The same for everyone']);
});

test('the owner of a shared list keeps its order to themselves, and gives it back', async ({
  baseURL, page, seedAuthenticatedSession, switchAuthenticatedUser,
}) => {
  const list = createE2ESharedWatchlist('Movie night');
  const path = `/watchlist/${list.id}`;
  const sort = sortButton(page);
  const offers = async (text: string, view = page) => {
    const menu = await openMenu(view);
    const isThere = (await menu.textContent())!.includes(text);
    await view.keyboard.press('Escape');
    return isThere;
  };
  const ownerLine = 'List order Only the owner can change it';
  const everyone = page.getByRole('radio', { name: /^Everyone on the list/ });
  const onlyMe = page.getByRole('radio', { name: /^Only me/ });
  const saved = () => expect(page.getByText('Saving…')).toHaveCount(0);

  await page.setViewportSize({ width: 382, height: 844 });
  await seedAuthenticatedSession({
    sharedState: {
      inviteLinks: [],
      memberships: [createE2EWatchlistMember({ userId: E2E_COLLABORATOR_USER.id, watchlistId: list.id })],
    },
    watchlists: [list],
  });
  await seedMovies(page, baseURL!, ['Alpha', 'Bravo', 'Charlie'], list.id);
  await page.goto(path);
  await chooseFromMenu(page, 'Make an order…');
  await page.getByRole('button', { name: /^Everyone on the list/ }).click();
  await page.getByRole('button', { name: 'Move Charlie to the top' }).click();
  await saved();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(everyone).toBeChecked();

  // The other person is arranging when the owner chooses "Only me".
  await switchAuthenticatedUser('collaborator');
  await page.goto(path);
  await expect(onlyMe).toHaveCount(0);
  await chooseFromMenu(page, 'Change order');
  await switchAuthenticatedUser('owner');
  const ownerPage = await page.context().newPage();
  await ownerPage.setViewportSize({ width: 382, height: 844 });
  await ownerPage.goto(path);
  const ownersOnlyMe = ownerPage.getByRole('radio', { name: /^Only me/ });
  await expect(ownersOnlyMe).not.toBeChecked({ timeout: 20_000 });
  await ownerPage.waitForLoadState('networkidle');
  const choiceSaved = ownerPage.waitForResponse((response) => response.request().method() === 'PATCH');
  await ownersOnlyMe.check();
  expect((await choiceSaved).status()).toBe(204);
  await expect(ownerPage.getByText('Saving…')).toHaveCount(0);
  await expect(ownersOnlyMe).toBeChecked();
  await expect(ownersOnlyMe).toBeFocused();
  expect(await ownerPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await offers('Change order', ownerPage)).toBe(true);
  await ownerPage.close();

  await switchAuthenticatedUser('collaborator');
  await page.getByRole('button', { name: 'Move Alpha to the top' }).click();
  await expect(page.getByRole('main').getByRole('alert'))
    .toContainText('Only the list’s owner can change the list order now.');
  expect(await offers(ownerLine)).toBe(true);
  expect(await offers('Change order')).toBe(false);
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);

  // Their own order is still theirs to make, without a question.
  await page.reload();
  await chooseFromMenu(page, 'Make my order');
  await page.getByRole('button', { name: 'Move Bravo to the top' }).click();
  await saved();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(sort).toHaveText(/My order$/);

  await switchAuthenticatedUser('owner');
  await page.goto(path);
  await expect(onlyMe).toBeChecked({ timeout: 20_000 });
  await page.waitForLoadState('networkidle');
  await everyone.check();
  await saved();

  await switchAuthenticatedUser('collaborator');
  await page.goto(path);
  expect(await offers('Change order')).toBe(true);
  expect(await offers(ownerLine)).toBe(false);
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);
});

test('an order is worked out two movies at a time, with the keyboard, and stays', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const wanted = ['Delta', 'Bravo', 'Echo', 'Alpha'];
  const asked: string[] = [];
  const question = page.getByRole('heading', { name: /^Which would you rather watch\?/ });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  /** Never waits, since the question can go away at any moment. */
  const askedNow = async () => (await question.allTextContents())[0];
  /** Answers for the order in `wanted`, until `isDone`. */
  const answerUntil = async (isDone: () => Promise<boolean>) => {
    let last = '';

    while (true) {
      await expect.poll(async () => await isDone() || ![undefined, last].includes(await askedNow())).toBe(true);
      if (await isDone()) return;
      await expect(question).toBeFocused();
      last = (await askedNow())!;
      const [movie, other] = /watch\? (\w+) or (\w+)\?/.exec(last)!.slice(1);
      asked.push(`${movie} ${other}`);
      const isFirst = wanted.indexOf(movie) < wanted.indexOf(other);
      await page.keyboard.press('Tab');
      if (!isFirst) await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: isFirst ? movie : other, exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
    }
  };

  await page.setViewportSize({ width: 320, height: 700 });
  await seedAuthenticatedSession();
  await seedMovies(page, baseURL!, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']);
  await page.goto(LIST_PATH);
  await chooseFromMenu(page, 'Help me order');
  await expect(page.getByRole('heading', { name: 'Pick up to 5 movies' })).toBeFocused();
  // All five are suggested. Picked again, they are asked about in this order.
  for (const title of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', ...[...wanted].sort()]) {
    await page.getByRole('button', { name: title, exact: true }).press('Enter');
  }
  expect(await fits()).toBe(true);
  await page.getByRole('button', { name: 'Start with these 4' }).press('Enter');
  await answerUntil(async () => (await askedNow())?.includes('? Delta') ?? false);
  expect(await fits()).toBe(true);

  // Meanwhile Bravo is removed in another tab. The movie after Delta starts from what is left.
  const removal = await context.request.delete(
    `/api/watchlist/item-bravo?watchlist_id=${E2E_PERSONAL_WATCHLIST_ID}`, { headers: { origin: baseURL! } },
  );
  expect(removal.ok()).toBe(true);
  const enough = page.getByRole('button', { name: 'That’s enough for now' });
  await answerUntil(async () => await enough.count() > 0);
  await expect(page.getByRole('heading', { name: 'The order so far 3 of 4 placed' })).toBeFocused();
  expect(await fits()).toBe(true);
  expect(asked.filter((pair) => pair.startsWith('Echo'))).toEqual(['Echo Alpha', 'Echo Delta']);
  await enough.press('Enter');

  await expect(sortButton(page)).toHaveText(/Custom order$/);
  await expect(movieTitles(page)).toHaveText(['Delta', 'Echo', 'Alpha', 'Not placed yet']);
  await page.reload();
  await expect(movieTitles(page)).toHaveText(['Delta', 'Echo', 'Alpha', 'Not placed yet'], { timeout: 20_000 });

  // Dragging works as usual after it.
  await chooseFromMenu(page, 'Change order');
  await drag(page, 'Delta', 'Echo');
  await expect(rowTitles(page)).toHaveText(['Echo', 'Delta', 'Alpha', 'Not placed yet', 'Charlie']);
});

test('a big list is ordered a round at a time, and goes on after a reload', async ({
  baseURL, page, seedAuthenticatedSession,
}) => {
  const titles = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'];
  const picked = page.getByRole('listitem').getByRole('button', { pressed: true });
  const pick = page.getByRole('heading', { name: 'Pick up to 5 movies' });
  const enough = page.getByRole('button', { name: 'That’s enough for now' });
  const cantChoose = page.getByRole('button', { name: 'I can’t choose', disabled: false });
  const answerAll = async () => {
    while (true) {
      await expect(cantChoose.or(enough)).toBeVisible();
      if (await enough.isVisible()) return;
      // It can go away at any moment, once the last answer is saved.
      await cantChoose.click({ timeout: 2_000 }).catch(() => {});
    }
  };

  await seedAuthenticatedSession();
  await seedMovies(page, baseURL!, titles);
  await page.goto(LIST_PATH);
  await chooseFromMenu(page, 'Help me order');
  await expect(pick).toBeFocused();
  await expect(picked).toHaveCount(5);
  await page.getByRole('button', { name: 'Start with these 5' }).click();
  await answerAll();
  await expect(page.getByRole('heading', { name: 'The order so far 5 of 7 placed' })).toBeFocused();
  await expect(page.getByRole('listitem').filter({ hasText: 'New' })).toHaveCount(5);
  await enough.click();
  await expect(movieTitles(page)).toHaveCount(6);
  const placed = await movieTitles(page).allTextContents();
  expect(placed[5]).toBe('Not placed yet');

  await page.reload();
  await chooseFromMenu(page, 'Help me order');
  await expect(pick).toBeFocused();
  await expect(picked).toHaveCount(2);
  for (const title of titles.filter((entry) => !placed.includes(entry))) await expect(picked.filter({ hasText: title })).toHaveCount(1);
  await page.getByRole('button', { name: 'Start with these 2' }).click();
  await answerAll();
  await expect(page.getByRole('heading', { name: 'The order so far 7 of 7 placed' })).toBeFocused();

  // Every movie has a place now, so the next round is a check.
  await page.getByRole('button', { name: 'Check the order' }).click();
  await expect(page.getByRole('heading', { name: /^Still the right way round\?/ })).toBeFocused();
  await page.getByRole('button', { name: 'Swap them' }).click();
  await expect(page.getByText('Pair 2 of 5')).toBeVisible();
});

test('a finger drags a movie past the edge of the screen, which scrolls only then', async ({
  baseURL, browser,
}) => {
  const context = await browser.newContext({
    baseURL, hasTouch: true, isMobile: true, viewport: { width: 382, height: 600 },
  });
  const page = await context.newPage();
  await context.addCookies([{ name: 'moviecal-e2e-auth', url: baseURL!, value: 'authenticated' }]);
  await seedMovies(page, baseURL!, ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']);
  await page.goto(LIST_PATH);
  await chooseFromMenu(page, 'Make custom order');
  await page.getByRole('button', { name: 'Start with all, soonest first' }).tap();
  await expect(page.getByText('Saving…')).toHaveCount(0);

  const touch = await context.newCDPSession(page);
  const send = (type: 'touchEnd' | 'touchMove' | 'touchStart', x: number, y: number) =>
    touch.send('Input.dispatchTouchEvent', { touchPoints: type === 'touchEnd' ? [] : [{ x, y }], type });
  const scrollY = () => page.evaluate(() => window.scrollY);

  await handleOf(page, 'Two').evaluate((handle) => handle.scrollIntoView({ block: 'center' }));
  const handle = (await handleOf(page, 'Two').boundingBox())!;
  const x = handle.x + 20;
  const y = handle.y + 20;
  const before = await scrollY();

  await send('touchStart', x, y);
  await send('touchMove', x, y + 15);
  // Held in the middle of the screen, nothing scrolls.
  await page.waitForTimeout(200);
  expect(await scrollY()).toBe(before);
  await send('touchMove', x, 590);
  await expect.poll(scrollY).toBeGreaterThan(before + 100);
  await expect(page.getByRole('button', { name: 'Clear custom order' })).toBeInViewport();
  await send('touchEnd', x, 590);
  await expect(rowTitles(page).last()).toHaveText('Two');

  await context.close();
});

test('a list imported into an arranged one keeps the pasted order below it', async ({
  page, seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession([TEST_TMDB_IDS.MATRIX]);
  await page.goto(LIST_PATH);
  await chooseFromMenu(page, 'Make custom order');
  await page.getByRole('button', { name: 'Move The Matrix to the top' }).click();
  await expect(page.getByText('Saving…')).toHaveCount(0);

  await page.goto(`/watchlist/import?list=${E2E_PERSONAL_WATCHLIST_ID}`);
  await page.getByLabel('Movie titles').fill('Inception (2010)');
  await page.getByRole('button', { name: 'Find matches' }).click();
  await page.getByRole('button', { name: 'Save 1 movie' }).click();
  await expect(page.getByText('It’s at the bottom until you place it.')).toBeVisible();
  await page.getByRole('link', { name: 'Help me order' }).click();
  await expect(page.getByRole('heading', { name: 'Pick up to 5 movies' })).toBeFocused({ timeout: 20_000 });
  await expect(page).toHaveURL(LIST_PATH);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(movieTitles(page)).toHaveText(['The Matrix', 'Not placed yet'], { timeout: 20_000 });
  await expect(page.getByRole('list', { name: 'Not placed yet' })).toContainText('Inception');
});

test('a movie is placed right after it is added, and the next one is left last', async ({
  baseURL, page, seedAuthenticatedSession,
}) => {
  await page.route('**/api/movies/search**', (route) => route.fulfill({ json: {
    page: 1, results: buildNormalizedMovieSummaries([TEST_TMDB_IDS.MATRIX, TEST_TMDB_IDS.INCEPTION]), totalPages: 1,
  } }));
  await page.setViewportSize({ width: 320, height: 700 });
  await seedAuthenticatedSession();
  await seedMovies(page, baseURL!, ['Alpha', 'Bravo', 'Charlie']);
  await page.goto(LIST_PATH);
  await chooseFromMenu(page, 'Make custom order');
  await page.getByRole('button', { name: 'Start with all, soonest first' }).click();
  await expect(page.getByText('Saving…')).toHaveCount(0);

  await page.goto(`/search?list=${E2E_PERSONAL_WATCHLIST_ID}&q=a`);
  const result = (title: string) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) });
  const question = page.getByRole('heading', { name: /^Which would you rather watch\?/ });
  await result('The Matrix').getByRole('button', { name: 'Add to My watchlist' }).click();
  await result('The Matrix').getByRole('button', { name: 'Place it' }).press('Enter');
  await expect(question).toHaveText('Which would you rather watch? The Matrix or Bravo?');
  await expect(question).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(question).toHaveText('Which would you rather watch? The Matrix or Alpha?');

  // Reading what a movie is about, on top of the question, doesn't answer it.
  const about = page.getByRole('button', { name: 'About The Matrix' });
  const dialog = page.getByRole('dialog', { name: 'The Matrix' });
  await about.press('Enter');
  await expect(dialog.getByText('Directed by Lana Wachowski, Lilly Wachowski')).toBeVisible();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(about).toBeFocused();
  await about.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(question).toHaveText('Which would you rather watch? The Matrix or Alpha?');
  await page.getByRole('button', { name: 'Alpha', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'The Matrix is now after Alpha' })).toBeFocused();

  await result('Inception').getByRole('button', { name: 'Add to My watchlist' }).click();
  await expect(result('Inception').getByRole('button', { name: 'Place it' })).toBeVisible();
  await page.goto(LIST_PATH);
  await page.reload();
  await expect(movieTitles(page))
    .toHaveText(['Alpha', 'The Matrix', 'Bravo', 'Charlie', 'Not placed yet'], { timeout: 20_000 });
  await expect(page.getByRole('list', { name: 'Not placed yet' }).getByRole('heading')).toHaveText(['Inception']);
});

test('a list is sorted, filtered and ordered from the keyboard at 320 wide', async ({
  baseURL, page, seedAuthenticatedSession,
}) => {
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const press = async (...keys: string[]) => { for (const key of keys) await page.keyboard.press(key); };

  await page.setViewportSize({ width: 320, height: 480 });
  await seedAuthenticatedSession();
  await seedMovies(page, baseURL!, ['Bravo', 'Alpha']);
  await page.goto(LIST_PATH);
  await page.keyboard.press('Tab');

  const menu = await openMenu(page);
  await expect(menu).toBeInViewport({ ratio: 1 });
  expect(await fits()).toBe(true);
  // From the first item back around to the last, which is the last filter.
  await press('Home', 'ArrowUp', 'ArrowUp', 'Enter');
  await expect(sortButton(page)).toBeFocused();
  await expect(sortButton(page)).toHaveText(/Release date: soonest first · Upcoming$/);
  await expect(page).toHaveURL(`${LIST_PATH}?filter=upcoming`);
  await expect(page.getByText(/^A movie counts as released/)).toBeVisible();
  expect(await fits()).toBe(true);

  await chooseFromMenu(page, 'Title');
  await expect(movieTitles(page)).toHaveText(['Alpha', 'Bravo']);
  await chooseFromMenu(page, 'Help me order');
  await expect(page.getByRole('heading', { name: 'Pick up to 5 movies' })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(sortButton(page)).toBeFocused();
  await expect(page).toHaveURL(`${LIST_PATH}?sort=title`);
  await expect(page.getByText(/^A movie counts as released/)).toHaveCount(0);

  await page.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 });
  expect(await fits()).toBe(true);
  await press('Enter');
  await page.waitForURL(`**/watchlist/import?list=${E2E_PERSONAL_WATCHLIST_ID}`);
});
