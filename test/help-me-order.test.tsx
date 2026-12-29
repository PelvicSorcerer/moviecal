// @vitest-environment jsdom

import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import { buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary } from './support';
import { chooseFromMenu, offeredOrders, sortedBy } from './support/menus';

type Props = Parameters<typeof WatchlistDetailClient>[0];

const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

let requests: Array<{ answer(status: number, body?: object): void; body: unknown; fail(): void; line: string }>;

beforeEach(() => {
  requests = [];
  refresh.mockReset();
  window.history.replaceState(null, '', '/watchlist/list-1');
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => new Promise((resolve, reject) => {
    requests.push({
      answer: (status, body) => resolve(new Response(body ? JSON.stringify(body) : null, { status })),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      fail: () => reject(new TypeError('Failed to fetch')),
      line: `${init.method} ${url}`,
    });
  })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Movies in the order they were added. The ones in `list` and `own` have a place there. */
function build(titles: string, list = '', own = '') {
  const placeIn = (order: string, title: string) => (
    order.includes(title) ? { position: order.indexOf(title) * 5 } : null
  );

  return [...titles].map((title) => ({
    ...buildWatchlistItem({
      addedAt: `2026-12-${10 + title.charCodeAt(0) - 65}T00:00:00.000Z`,
      id: title,
      movie: buildWatchlistMovie(undefined, { id: title.charCodeAt(0), title }),
    }),
    listPlace: placeIn(list, title),
    ownPlace: placeIn(own, title),
  }));
}

/** What the next refresh brings. Without it, nothing new. */
let onServer: Partial<Props> | null;

function show(props: Partial<Props>) {
  onServer = null;

  function Page() {
    const [read, setRead] = useState<Partial<Props>>({});
    refresh.mockImplementation(() => {
      if (onServer) setRead(onServer);
    });

    return (
      <WatchlistDetailClient
        canChangeOrder
        initialItems={build('ABCDEFG')}
        watchlist={buildWatchlistSummary({ id: 'list-1' })}
        {...props}
        {...read}
      />
    );
  }

  return render(<Page />);
}

const shared = { canChangeOwnOrder: true, watchlist: buildWatchlistSummary({ id: 'list-1', kind: 'shared' }) };
const button = (name: RegExp | string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = async (name: RegExp | string) => {
  // It is in the sort menu, and a button while arranging.
  if (name === 'Help me order' && !screen.queryByRole('button', { name })) chooseFromMenu(name);
  else await act(async () => { fireEvent.click(button(name)); });
};
const answer = (status: number, body?: object) =>
  act(async () => requests[requests.length - 1].answer(status, body));
const heading = () => document.activeElement?.textContent;
const asks = (movie: string, other: string) => `Which would you rather watch? ${movie} or ${other}?`;
const headings = () => screen.getAllByRole('heading').map((entry) => entry.textContent).slice(2).join(' ');
const sent = () => requests.map(({ body, line }) => [line, body]);
const put = (id: string, afterItemId: string | null, roughly = false, route = 'place') => (
  [`PUT /api/watchlist/${id}/${route}?watchlist_id=list-1`, { afterItemId, roughly }]
);

const pickedNow = () => screen.queryAllByRole('listitem')
  .filter((row) => row.textContent!.includes('Picked')).map((row) => row.textContent!.replace('Picked', ''));
const listed = () => screen.getAllByRole('listitem').map((row) => row.textContent!.replace('Picked', ''));
/** The rows once a round is done. */
const orderNow = () => listed().map((row) => row.replace('No poster', '')).join(' ');

/** Opens it and starts with these movies instead of the suggested ones. */
async function start(titles: string) {
  await press('Help me order');
  for (const title of pickedNow()) await press(title);
  for (const title of titles) await press(title);
  await press(/^Start with/);
}

it('lets a person pick up to five movies that wait for a place', async () => {
  show({ initialItems: build('ABCDEFGH', 'H'), initialWatched: { 65: '2026-12-20T00:00:00.000Z' } });
  await press('Help me order');

  expect(heading()).toBe('Pick up to 5 movies');
  expect(screen.getByText('1 of 7 placed')).toBeTruthy();
  // Not the one that has a place, nor the watched one. Five are suggested, and come first.
  expect(listed().sort()).toEqual([...'BCDEFG']);
  expect(pickedNow()).toHaveLength(5);
  expect(listed().slice(0, 5)).toEqual(pickedNow());
  for (const title of pickedNow()) await press(title);
  expect(button('Start').disabled).toBe(true);
  await press('B');
  expect(button('B').getAttribute('aria-pressed')).toBe('true');
  expect(button('B').textContent).toContain('Picked');
  expect(button('Start with this one')).toBeTruthy();
  for (const title of 'CDEF') await press(title);
  expect(button('G').disabled).toBe(true);
  await press('C');
  expect(button('G').disabled).toBe(false);
  expect(button('Start with these 4')).toBeTruthy();

  await press('Cancel');
  expect(requests).toEqual([]);
  expect(document.activeElement?.textContent).toMatch(/^Sort and filter/);
});

it('saves each movie as soon as it has a place, and ends with the order so far', async () => {
  show({});
  await start('CAB');

  // The first one needs no question.
  expect(sent()).toEqual([put('C', null)]);
  await answer(204);
  expect(heading()).toBe(asks('A', 'C'));
  expect(screen.getByText('Movie 2 of 3 in this round')).toBeTruthy();
  await press('A');
  expect(screen.getByText('Saving…')).toBeTruthy();
  expect(heading()).toBe(asks('A', 'C'));
  // While it is being saved, nothing can be answered.
  await press('C');
  expect(sent().slice(1)).toEqual([put('A', null)]);
  await answer(204);

  expect(heading()).toBe(asks('B', 'C'));
  await press('I can’t choose');
  expect(sent().slice(2)).toEqual([put('B', 'C', true)]);
  await answer(204);

  expect(heading()).toBe('The order so far 3 of 7 placed');
  expect(orderNow()).toBe('1ANew 2CNew 3BNew');
  expect(screen.getByText('Not placed yet (4)')).toBeTruthy();
  await press('That’s enough for now');
  expect(headings()).toBe('A C B Not placed yet D E F G');
  expect(sortedBy()).toBe('Custom order');
  expect(screen.getByText('Placed 3 movies.')).toBeTruthy();
  expect(document.activeElement?.textContent).toMatch(/^Sort and filter/);
});

it('ignores the second click of a double click', async () => {
  show({ initialItems: build('ABCD', 'ABC') });
  await start('D');
  expect(heading()).toBe(asks('D', 'B'));
  await press('D');
  await act(async () => { fireEvent.click(button('A'), { detail: 2 }); });
  expect(heading()).toBe(asks('D', 'A'));
  expect(requests).toEqual([]);
});

it('goes back one question, also to the movie before', async () => {
  show({ initialItems: build('ABCD', 'AB') });
  await start('CD');
  expect(heading()).toBe(asks('C', 'B'));
  expect(screen.queryByRole('button', { name: 'Previous question' })).toBeNull();
  await press('C');
  expect(heading()).toBe(asks('C', 'A'));
  await press('Previous question');
  expect(heading()).toBe(asks('C', 'B'));
  await press('B');
  expect(sent()).toEqual([put('C', 'B')]);
  await answer(204);

  expect(heading()).toBe(asks('D', 'B'));
  await press('Previous question');
  expect(heading()).toBe(asks('C', 'B'));
  expect(screen.getByText('Movie 1 of 2 in this round')).toBeTruthy();
  await press('C');
  await press('C');
  expect(sent().slice(1)).toEqual([put('C', null)]);
  await answer(204);
  // The movie that was asked about still gets its turn.
  expect(heading()).toBe(asks('D', 'A'));
});

it('keeps what was placed when the person stops, and the rest waits', async () => {
  show({ initialItems: build('ABCD', 'A') });
  await start('BCD');
  await press('B');
  await answer(204);
  expect(heading()).toBe(asks('C', 'A'));
  await press('C');
  await press('B');
  // Stopped while this place is being saved, which goes on.
  await press('Stop');
  expect(headings()).toBe('B C A Not placed yet D');
  await answer(204);

  expect(requests).toHaveLength(2);
  expect(headings()).toBe('B C A Not placed yet D');
  await press('Help me order');
  expect(listed()).toEqual(['D']);
});

it('says so in the list when a place can’t be saved after the person stopped', async () => {
  show({ initialItems: build('ABC', 'A') });
  await start('B');
  await press('B');
  await press('Stop');
  await act(async () => requests[0].fail());

  expect(screen.getByRole('alert').textContent).toContain('We couldn’t save your last change');
  expect(headings()).toBe('A Not placed yet B C');
});

it('starts each movie from the latest order, and passes over the ones that are gone', async () => {
  show({ initialItems: build('ABCDE', 'A') });
  await start('BCD');
  await press('B');
  // Meanwhile someone removed C and placed E first.
  onServer = { initialItems: build('ABDE', 'EBA') };
  await answer(204);

  expect(heading()).toBe(asks('D', 'B'));
  await press('B');
  expect(heading()).toBe(asks('D', 'A'));
  await press('A');
  onServer = { initialItems: build('ABDE', 'EBAD') };
  await answer(204);
  await press('Done');
  expect(headings()).toBe('E B A D');
});

it('asks about a movie again when the order changed under it', async () => {
  show({ initialItems: build('ABC', 'AB') });
  await start('C');
  await press('B');
  onServer = { initialItems: build('ABC', 'A') };
  await answer(409);

  expect(screen.getByText('The order changed in the meantime, so we’re asking about C again.')).toBeTruthy();
  expect(heading()).toBe(asks('C', 'A'));
  await press('C');
  expect(sent().slice(1)).toEqual([put('C', null)]);
});

it.each(['offline', 'refused'])('offers to save a place again: %s', async (reason) => {
  show({ initialItems: build('ABC', 'A') });
  await start('BC');
  await press('A');
  if (reason === 'offline') await act(async () => requests[0].fail());
  else await answer(500);

  expect(heading()).toBe('We couldn’t save the place');
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Try again');
  expect(sent()).toEqual([put('B', 'A'), put('B', 'A')]);
  await answer(204);
  expect(heading()).toBe(asks('C', 'B'));
});

it('asks whom the order is for on a shared list, and changes only that one', async () => {
  show({ ...shared, initialItems: build('ABC') });
  await press('Help me order');
  expect(heading()).toBe('Who is this order for?');
  await press(/^Just me/);
  expect(screen.getByText(/Only you see this order\./)).toBeTruthy();
  await press('Cancel');
  await press('Help me order');
  await press(/^Just me/);
  for (const title of 'AC') await press(title);
  await press('Start with this one');
  expect(sent()).toEqual([put('B', null, false, 'own-place')]);
  await answer(204);
  await press('That’s enough for now');

  expect(sortedBy()).toBe('My order');
  // The order on screen needs no question.
  await press('Help me order');
  expect(heading()).toBe('Pick up to 5 movies');
});

it('asks nothing of someone who can change only their own order', async () => {
  show({ ...shared, canChangeOrder: false, initialItems: build('AB', 'AB') });
  await press('Help me order');
  expect(heading()).toBe('Pick up to 5 movies');
  expect(screen.getByText(/Only you see this order\./)).toBeTruthy();
});

it('ends when the owner keeps the list order to themselves', async () => {
  show({ ...shared, initialItems: build('ABC', 'A') });
  await start('B');
  await press('B');
  onServer = { canChangeOrder: false, onlyOwnerCanChangeOrder: true };
  await answer(403, { code: 'only_owner_can_change' });

  expect(heading()).toBe('You can’t change this order any more');
  expect(screen.getByText(/Only the list’s owner can change the list order now\./)).toBeTruthy();
  await press('Close');
  expect(headings()).toBe('A Not placed yet B C');
});

it('goes on with the movies that are left, and then offers a check', async () => {
  show({ initialItems: build('ABCDEFG') });
  await press('Help me order');
  const first = pickedNow();
  await press('Start with these 5');
  await answer(204);

  const answerAll = async () => {
    while (heading()?.startsWith('Which')) {
      const count = requests.length;
      await press(/^.$/.exec(heading()!.split('? ')[1][0])![0]);
      if (requests.length > count) await answer(204);
    }
  };
  await answerAll();
  expect(heading()).toBe('The order so far 5 of 7 placed');
  expect(listed()).toHaveLength(5);

  await press('Another 2');
  expect(heading()).toBe('Pick up to 5 movies');
  expect(pickedNow().sort()).toEqual([...'ABCDEFG'].filter((title) => !first.includes(title)));
  expect(button('Done')).toBeTruthy();
  await press('Start with these 2');
  await answerAll();
  expect(heading()).toBe('The order so far 7 of 7 placed');
  expect(screen.queryByText(/^Not placed yet/)).toBeNull();
  await press('Check the order');
  expect(heading()).toMatch(/^Still the right way round\?/);
  expect(screen.getByText('Pair 1 of 5')).toBeTruthy();
});

it('suggests other movies each time', async () => {
  const starts = new Set<string>();

  for (let time = 0; time < 5; time += 1) {
    show({ initialItems: build('ABCDEFGHIJKLMNOPQRSTUVWXYZ') });
    await press('Help me order');
    starts.add(pickedNow().sort().join(''));
    cleanup();
  }
  expect(starts.size).toBeGreaterThan(1);
});

it('leaves a skipped movie without a place, and doesn’t suggest it again', async () => {
  show({ initialItems: build('ABCDE', 'ABC') });
  await start('DE');
  await press('B');
  expect(heading()).toBe(asks('D', 'C'));
  await press('Skip D');
  expect(requests).toEqual([]);
  expect(heading()).toBe(asks('E', 'B'));
  // Back where it was skipped, and skipped again.
  await press('Previous question');
  expect(heading()).toBe(asks('D', 'C'));
  await press('Skip D');
  await press('E');
  await press('E');
  await answer(204);

  expect(orderNow()).toBe('1ENew 2A 3B 4C');
  expect(screen.getByText('Not placed yet (1)')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^(One more|Another)/ })).toBeNull();
  await press('That’s enough for now');
  await press('Help me order');
  expect(pickedNow()).toEqual([]);
  expect(listed()).toEqual(['D']);
});

it('offers no skip for a movie that already got its place', async () => {
  show({ initialItems: build('ABC', 'A') });
  await start('BC');
  await press('B');
  await answer(204);
  await press('Previous question');
  expect(heading()).toBe(asks('B', 'A'));
  expect(screen.queryByRole('button', { name: /^Skip/ })).toBeNull();
});

const checks = (upper: string, lower: string) => `Still the right way round? ${upper}, then ${lower}`;
/** Both saves of an answer about a pair. */
async function saveBoth() {
  await answer(204);
  await answer(204);
}

it('checks pairs once every movie has a place, and changes only the swapped ones', async () => {
  // E is hidden as watched, and keeps its place between B and C.
  show({ initialItems: build('ABCDE', 'ABECD'), initialWatched: { 69: '2026-12-20T00:00:00.000Z' } });
  await press('Help me order');
  expect(heading()).toBe(checks('A', 'B'));
  expect(screen.getByText('Now 1st')).toBeTruthy();
  expect(requests).toEqual([]);

  await press('Yes, keep it');
  expect(screen.getByText('Saving…')).toBeTruthy();
  await press('Swap them');
  await saveBoth();
  expect(sent()).toEqual([put('A', null), put('B', 'A')]);
  expect(heading()).toBe(checks('C', 'D'));
  expect(screen.getByText('Pair 2 of 3')).toBeTruthy();
  await press('Swap them');
  await saveBoth();
  expect(sent().slice(2)).toEqual([put('D', 'E'), put('C', 'D')]);
  expect(heading()).toBe(checks('B', 'D'));
  await press('Yes, keep it');
  await saveBoth();
  expect(sent().slice(4)).toEqual([put('B', 'A'), put('D', 'E')]);

  expect(heading()).toBe('The order now 4 of 4 placed');
  expect(orderNow()).toBe('1A 2B 3DSwapped 4CSwapped');
  expect(screen.queryByRole('button', { name: /^Check/ })).toBeNull();
  await press('Done');
  expect(headings()).toBe('A B D C');
});

it('says when a check changed nothing', async () => {
  show({ initialItems: build('ABC', 'ABC') });
  await press('Help me order');
  await press('Yes, keep it');
  await saveBoth();
  await press('Yes, keep it');
  await saveBoth();
  expect(screen.getByText('Nothing changed.')).toBeTruthy();
  await press('Done');
  expect(sortedBy()).toBe('Custom order');
});

it('saves the whole answer about a pair when the person stops', async () => {
  show({ initialItems: build('ABC', 'ABC') });
  await press('Help me order');
  await press('Swap them');
  await press('Stop');
  await saveBoth();
  expect(sent()).toEqual([put('B', null), put('A', 'B')]);
  expect(headings()).toBe('B A C');
});

it('saves what is left of an answer about a pair again', async () => {
  show({ initialItems: build('AB', 'AB') });
  await press('Help me order');
  await press('Swap them');
  await answer(204);
  await act(async () => requests[1].fail());
  expect(heading()).toBe('We couldn’t save your answer');
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Try again');
  expect(sent().slice(2)).toEqual([put('A', 'B')]);
  await answer(204);
  expect(orderNow()).toBe('1BSwapped 2ASwapped');
});

it('goes on with a pair that is still there when the order changed during a check', async () => {
  show({ initialItems: build('ABC', 'ABC') });
  await press('Help me order');
  await press('Swap them');
  onServer = { initialItems: build('ABC', 'BC') };
  await answer(409);
  expect(heading()).toBe(checks('B', 'C'));
  expect(screen.getByText('The order changed in the meantime.')).toBeTruthy();
  expect(screen.getByText('Pair 1 of 2')).toBeTruthy();
});

it('ends a check when the person can no longer change the order', async () => {
  show({ ...shared, canChangeOwnOrder: false, initialItems: build('AB', 'AB') });
  await press('Help me order');
  await press('Swap them');
  onServer = { canChangeOrder: false, onlyOwnerCanChangeOrder: true };
  await answer(403, { code: 'only_owner_can_change' });
  expect(heading()).toBe('You can’t change this order any more');
  expect(requests).toHaveLength(1);
});

it('is offered only while a movie waits or two can be checked, and the person can change the order', () => {
  show({ canChangeOrder: false });
  expect(offeredOrders().join()).not.toContain('Help me order');
  cleanup();
  show({ initialItems: build('A', 'A') });
  expect(offeredOrders().join()).not.toContain('Help me order');
});

it('is offered where a new order is made, and is gone after a look at Watched', async () => {
  show({ initialItems: build('AB') });
  chooseFromMenu('Make custom order');
  await press('Help me order');
  expect(heading()).toBe('Pick up to 5 movies');
  await press(/^Watched/);
  await press(/^To watch/);
  expect(screen.queryByText('Pick up to 5 movies')).toBeNull();
});

it.each([
  ['own', shared, 'Pick up to 5 movies'],
  ['list', { ...shared, canChangeOrder: false }, null],
  ['nonsense', shared, null],
])('opens from the link after an import, once: ?help=%s', async (order, props, opens) => {
  window.history.replaceState(null, '', `/watchlist/list-1?sort=title&help=${order}`);
  show(props);

  expect(screen.queryByRole('heading', { name: 'Pick up to 5 movies' })?.textContent ?? null).toBe(opens);
  expect(window.location.search).toBe('?sort=title');
  if (!opens) return;
  expect(screen.getByText(/Only you see this order\./)).toBeTruthy();
  await press('Cancel');
  expect(offeredOrders().join()).toContain('Help me order');
});
