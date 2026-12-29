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

    await page.getByLabel('Sort movies').selectOption('custom');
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
    await expect(page.getByLabel('Sort movies')).toHaveValue('custom');
    await expect(movieTitles(page)).toHaveText(['Charlie', 'Bravo', 'Not placed yet']);
    await expect(page.getByRole('list', { name: 'Not placed yet' }).getByRole('heading'))
      .toHaveText(['Alpha', 'Delta']);

    // Another sort is for this visit only.
    await page.getByLabel('Sort movies').selectOption('release-soonest');
    await expect(page).toHaveURL(`${LIST_PATH}?sort=release-soonest`);
    await page.getByLabel('Sort movies').selectOption('custom');
    await expect(page).toHaveURL(LIST_PATH);

    await page.getByRole('button', { name: 'Change order' }).click();
    await page.getByRole('button', { name: 'Clear custom order' }).click();
    await page.getByRole('button', { name: 'Clear custom order' }).click();
    await expect(page.getByLabel('Sort movies')).toHaveValue('release-soonest');
    await expect(movieTitles(page)).toHaveText(['Alpha', 'Bravo', 'Charlie', 'Delta']);
  });
}

test('people on a shared list keep their own order beside the list order', async ({
  baseURL, page, seedAuthenticatedSession, switchAuthenticatedUser,
}) => {
  const list = createE2ESharedWatchlist('Movie night');
  const path = `/watchlist/${list.id}`;
  const sort = page.getByLabel('Sort movies');
  const arrangeFor = async (who: 'Everyone on the list' | 'Just me', title: string) => {
    await sort.selectOption({ label: 'Arrange this list…' }, { timeout: 20_000 });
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
  await arrangeFor('Just me', 'Charlie');

  await page.reload();
  await expect(sort).toHaveValue('own', { timeout: 20_000 });
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);
  await expect(sort.getByRole('option', { name: /^List order/ })).toHaveCount(0);

  // The other person sees no sign of it, and then makes one too.
  await switchAuthenticatedUser('collaborator');
  await page.goto(`${path}?sort=own`);
  await expect(sort).toHaveValue('release-soonest', { timeout: 20_000 });
  await expect(page).toHaveURL(path);
  await expect(sort.getByRole('option', { name: /order/ })).toHaveCount(0);
  await expect(movieTitles(page)).toHaveText(['Alpha', 'Bravo', 'Charlie']);
  await arrangeFor('Just me', 'Bravo');
  await sort.selectOption('everyones');
  await expect(page.getByText('Made from 2 of 2 people’s orders')).toBeVisible();
  await expect(movieTitles(page)).toHaveText(['Bravo', 'Charlie', 'Not placed yet']);
  await expect(page.getByRole('button', { name: 'Change order' })).toHaveCount(0);

  await arrangeFor('Everyone on the list', 'Alpha');
  await expect(sort).toHaveValue('custom');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await switchAuthenticatedUser('owner');
  await page.goto(path);
  await expect(sort).toHaveValue('custom', { timeout: 20_000 });
  await expect(movieTitles(page)).toHaveText(['Alpha', 'Not placed yet']);
  await sort.selectOption('own');
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);

  await page.getByRole('button', { name: 'Change order' }).click();
  await page.getByRole('button', { name: 'Clear my order' }).click();
  await page.getByRole('button', { name: 'Clear my order' }).click();
  await expect(sort).toHaveValue('custom');
  await expect(sort.getByRole('option', { name: /^(My|Everyone’s) order/ })).toHaveCount(0);
});

/** Until a page has started, what is done on it is lost, so this tries again. */
async function untilPageAnswers(act: () => Promise<unknown>, answer: Locator) {
  await expect(async () => {
    if (!await answer.isVisible()) await act();
    await expect(answer).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

test('the owner of a shared list keeps its order to themselves, and gives it back', async ({
  baseURL, page, seedAuthenticatedSession, switchAuthenticatedUser,
}) => {
  const list = createE2ESharedWatchlist('Movie night');
  const path = `/watchlist/${list.id}`;
  const sort = page.getByLabel('Sort movies');
  const change = page.getByRole('button', { name: 'Change order' });
  const ownerLine = page.getByText('The same for everyone. Only the list’s owner can change it.');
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
  await untilPageAnswers(
    () => sort.selectOption({ label: 'Arrange this list…' }), page.getByText('Who is this order for?'),
  );
  await page.getByRole('button', { name: /^Everyone on the list/ }).click();
  await page.getByRole('button', { name: 'Move Charlie to the top' }).click();
  await saved();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(everyone).toBeChecked();

  // The other person is arranging when the owner chooses "Only me".
  await switchAuthenticatedUser('collaborator');
  await page.goto(path);
  await expect(onlyMe).toHaveCount(0);
  await untilPageAnswers(() => change.click(), page.getByRole('button', { name: 'Done' }));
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
  await expect(ownerPage.getByRole('button', { name: 'Change order' })).toBeVisible();
  await ownerPage.close();

  await switchAuthenticatedUser('collaborator');
  await page.getByRole('button', { name: 'Move Alpha to the top' }).click();
  await expect(page.getByRole('main').getByRole('alert'))
    .toContainText('Only the list’s owner can change the list order now.');
  await expect(ownerLine).toBeVisible();
  await expect(change).toHaveCount(0);
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);

  // Their own order is still theirs to make, without a question.
  await page.reload();
  await untilPageAnswers(
    () => sort.selectOption({ label: 'Make my order' }), page.getByRole('button', { name: 'Done' }),
  );
  await page.getByRole('button', { name: 'Move Bravo to the top' }).click();
  await saved();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(sort).toHaveValue('own');

  await switchAuthenticatedUser('owner');
  await page.goto(path);
  await expect(onlyMe).toBeChecked({ timeout: 20_000 });
  await page.waitForLoadState('networkidle');
  await everyone.check();
  await saved();

  await switchAuthenticatedUser('collaborator');
  await page.goto(path);
  await expect(change).toBeVisible({ timeout: 20_000 });
  await expect(ownerLine).toHaveCount(0);
  await expect(movieTitles(page)).toHaveText(['Charlie', 'Not placed yet']);
});

test('an order is worked out two movies at a time, with the keyboard, and stays', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const wanted = ['Delta', 'Bravo', 'Echo', 'Alpha'];
  const asked: string[] = [];
  const question = page.getByRole('heading', { name: /^Which would you rather watch\?/ });
  const help = page.getByRole('button', { name: 'Help me order' });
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
  await untilPageAnswers(() => help.click(), page.getByRole('heading', { name: 'Pick up to 5 movies' }));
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

  await expect(page.getByLabel('Sort movies')).toHaveValue('custom');
  await expect(movieTitles(page)).toHaveText(['Delta', 'Echo', 'Alpha', 'Not placed yet']);
  await page.reload();
  await expect(movieTitles(page)).toHaveText(['Delta', 'Echo', 'Alpha', 'Not placed yet'], { timeout: 20_000 });

  // Dragging works as usual after it.
  await untilPageAnswers(
    () => page.getByRole('button', { name: 'Change order' }).click(), page.getByRole('button', { name: 'Done' }),
  );
  await drag(page, 'Delta', 'Echo');
  await expect(rowTitles(page)).toHaveText(['Echo', 'Delta', 'Alpha', 'Not placed yet', 'Charlie']);
});

test('a big list is ordered a round at a time, and goes on after a reload', async ({
  baseURL, page, seedAuthenticatedSession,
}) => {
  const titles = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'];
  const help = page.getByRole('button', { name: 'Help me order' });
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
  await untilPageAnswers(() => help.click(), pick);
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
  await untilPageAnswers(() => help.click(), pick);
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
  await page.getByLabel('Sort movies').selectOption('custom', { timeout: 20_000 });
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
  await page.getByLabel('Sort movies').selectOption('custom', { timeout: 20_000 });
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
  await untilPageAnswers(
    () => page.getByLabel('Sort movies').selectOption('custom'),
    page.getByRole('button', { name: 'Start with all, soonest first' }),
  );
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
