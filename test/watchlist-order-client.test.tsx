// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import type { ItemInList } from '../src/lib/watchlist';
import { buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary } from './support';
import { chooseFromMenu, offeredOrders, sortedBy } from './support/menus';

const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

/** Requests the page made and hasn't had an answer to yet. */
let requests: Array<{ answer(status: number, body?: object): void; body: unknown; fail(): void; line: string }>;

beforeEach(() => {
  requests = [];
  refresh.mockReset();
  window.history.replaceState(null, '', '/watchlist/list-1');
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => new Promise((resolve, reject) => {
    requests.push({
      answer: (status, answer) => resolve(new Response(answer ? JSON.stringify(answer) : null, { status })),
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

/** A list of these movies. The ones in `placed` have a place, in that order. */
function build(titles: string, placed = '') {
  return [...titles].map((title, index) => ({
    ...buildWatchlistItem({
      addedAt: `2026-12-0${index + 1}T00:00:00.000Z`,
      id: title,
      movie: buildWatchlistMovie(undefined, {
        id: index, releaseDate: `2099-01-0${9 - index}`, theaterStatus: 'left', title,
      }),
    }),
    listPlace: placed.includes(title) ? { position: placed.indexOf(title) * 5 } : null,
  }));
}

const shared = buildWatchlistSummary({ id: 'list-1', kind: 'shared' });

type Props = Partial<Parameters<typeof WatchlistDetailClient>[0]>;

function page(props: Props) {
  return (
    <WatchlistDetailClient
      canChangeOrder
      initialItems={build('ABC')}
      watchlist={buildWatchlistSummary({ id: 'list-1' })}
      {...props}
    />
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const answer = (status: number, body?: object) =>
  act(async () => requests[requests.length - 1].answer(status, body));
/** The movies and headings on screen, from the first movie row on. */
const shown = () => screen.getAllByRole('listitem')
  .map((row) => row.querySelector('p,h3,h4')?.textContent).join(' ');
const headings = () => screen.getAllByRole('heading').map((heading) => heading.textContent).slice(2).join(' ');

it('opens an arranged list in its order, with the rest under Not placed yet', () => {
  render(page({ initialItems: build('ABCD', 'CA') }));

  expect(sortedBy()).toBe('Custom order');
  expect(headings()).toBe('C A Not placed yet B D');
  expect(window.location.search).toBe('');

  chooseFromMenu('Release date: soonest first');
  expect(headings()).toBe('Left theaters A B C D');
  expect(window.location.search).toBe('?sort=release-soonest');
});

it('keeps the sort an address names, also on an arranged list', () => {
  window.history.replaceState(null, '', '/watchlist/list-1?sort=release-soonest');
  render(page({ initialItems: build('AB', 'AB') }));

  expect(sortedBy()).toBe('Release date: soonest first');
  expect(window.location.search).toBe('?sort=release-soonest');
});

it('opens a list nobody arranged on soonest first, also when the address names its order', () => {
  window.history.replaceState(null, '', '/watchlist/list-1?sort=custom');
  render(page({}));

  expect(sortedBy()).toBe('Release date: soonest first');
  expect(window.location.search).toBe('');
  expect(offeredOrders()).toEqual(['Make custom order', 'Help me order']);
});

it('shows the order without a way to change it to someone who can’t', () => {
  render(page({ canChangeOrder: false, initialItems: build('AB', 'BA') }));

  expect(headings()).toBe('B A');
  expect(offeredOrders()).toEqual(['✓Custom order']);
  cleanup();
  render(page({ canChangeOrder: false }));
  expect(offeredOrders()).toEqual([]);
});

it('starts arranging a list without an order, and saves one move at a time', async () => {
  window.history.replaceState(null, '', '/watchlist/list-1?filter=released');
  render(page({}));
  chooseFromMenu('Make custom order');

  expect(document.activeElement?.textContent).toBe('Change order');
  expect(shown()).toBe('Drag a movie up here, or press its up arrow, to place it. A B C');
  press('Move C up');
  press('Move A up');
  expect(shown()).toBe('C A Not placed yet B');
  expect(screen.getByText('Moved A to the bottom, below C.')).toBeTruthy();
  expect(requests.map(({ body, line }) => [line, body])).toEqual([
    ['PUT /api/watchlist/C/place?watchlist_id=list-1', { afterItemId: null }],
  ]);

  await answer(204);
  expect(requests[1]).toMatchObject({
    body: { afterItemId: 'C' }, line: 'PUT /api/watchlist/A/place?watchlist_id=list-1',
  });
  expect(refresh).not.toHaveBeenCalled();
  await answer(204);
  expect(refresh).toHaveBeenCalledOnce();

  press('Move A to Not placed yet');
  expect(shown()).toBe('C Not placed yet A B');
  await answer(204);
  expect(requests[2].line).toBe('DELETE /api/watchlist/A/place?watchlist_id=list-1');

  press('Done');
  expect(sortedBy()).toBe('Custom order');
  expect(headings()).toBe('C Not placed yet A B');
  expect(window.location.search).toBe('');
});

it('sends only the last of several moves of one movie that are still waiting', async () => {
  render(page({ initialItems: build('ABCD', 'ABCD') }));
  chooseFromMenu('Change order');
  press('Move D up');
  press('Move D up');
  press('Move D up');
  expect(shown()).toBe('D A B C');
  await answer(204);
  await answer(204);
  expect(requests.map(({ body }) => body)).toEqual([{ afterItemId: 'B' }, { afterItemId: null }]);
  expect(shown()).toBe('D A B C');
});

it('places every movie at once, also the ones watched', async () => {
  render(page({ initialWatched: { 1: '2026-12-20T00:00:00.000Z' } }));
  chooseFromMenu('Make custom order');
  press('Start with all, soonest first');

  // They have all left theaters, so the most recent goes first.
  expect(requests[0]).toMatchObject({
    body: { itemIds: ['A', 'B', 'C'] }, line: 'POST /api/watchlist/order?watchlist_id=list-1',
  });
  expect(shown()).toBe('A C');
  await answer(200);
  expect(shown()).toBe('A C');
});

it('goes back to what the server has when a move can’t be saved', async () => {
  const { rerender } = render(page({ initialItems: build('ABC', 'ABC') }));
  chooseFromMenu('Change order');
  press('Move B up');
  press('Move C up');
  await answer(204);
  await answer(409);

  expect(screen.getByRole('alert').textContent).toContain('the list is back in its saved order');
  expect(shown()).toBe('B A C');
  expect(refresh).toHaveBeenCalledOnce();

  // What the refresh brings: someone else had taken A out.
  rerender(page({ initialItems: build('ABC', 'CB') }));
  expect(shown()).toBe('C B Not placed yet A');
  press('Move B up');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('undoes a move made offline without leaving the page', async () => {
  render(page({ initialItems: build('AB', 'AB') }));
  chooseFromMenu('Change order');
  press('Move B up');
  await act(async () => requests[0].fail());

  expect(shown()).toBe('A B');
  expect(screen.getByRole('alert').textContent).toContain('Check your connection');
  expect(refresh).not.toHaveBeenCalled();
});

it('doesn’t let other people’s moves shift the rows after a refresh', () => {
  const { rerender } = render(page({ initialItems: build('AB', 'AB') }));
  chooseFromMenu('Change order');
  rerender(page({ initialItems: build('AB', 'BA') }));
  expect(shown()).toBe('A B');
});

it('asks before clearing the order for everyone on a shared list', async () => {
  render(page({ initialItems: build('AB', 'BA'), watchlist: shared }));

  expect(offeredOrders()[0]).toBe('✓List order The same for everyone');
  chooseFromMenu('Change order');
  press('Clear list order');
  expect(screen.getByText(/^Clear the list order for everyone\?/)).toBeTruthy();
  expect(requests).toEqual([]);
  press('Clear list order');
  expect(requests[0].line).toBe('DELETE /api/watchlist/order?watchlist_id=list-1');
  await answer(204);

  expect(sortedBy()).toBe('Release date: soonest first');
  expect(headings()).toBe('Left theaters A B');
});

it.each(['Change order', 'Help me order'])('shows all movies again for "%s" while a filter is on', (action) => {
  render(page({ initialItems: build('AB', 'BA') }));
  chooseFromMenu('Upcoming');
  expect(sortedBy()).toBe('Custom order · Upcoming');
  expect(headings()).toBe('B A');
  expect(screen.getByText(/^A movie counts as released/)).toBeTruthy();

  chooseFromMenu(action);
  expect(window.location.search).toBe('');
  expect(screen.queryByText(/^A movie counts as released/)).toBeNull();
  press(action === 'Change order' ? 'Done' : 'Stop');
  expect(sortedBy()).toBe('Custom order');
});

it('has the note about release dates also when the filter leaves no movies', () => {
  render(page({}));
  chooseFromMenu('Released');
  expect(screen.getByText('No movies match this filter')).toBeTruthy();
  expect(screen.getByText(/^A movie counts as released/)).toBeTruthy();
});

it('puts a watched movie back in its place on Undo', async () => {
  render(page({ initialItems: build('ABC', 'CBA') }));
  vi.mocked(fetch).mockImplementation(async (_url, init) => (
    Response.json({ watchedAt: init?.method === 'PUT' ? '2026-12-20T00:00:00.000Z' : null })
  ));
  fireEvent.click(screen.getAllByRole('button', { name: 'Mark as watched' })[1]);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(headings()).toBe('C B A'));
});

describe('on a shared list', () => {
  /** With a list order of `list` and the person's own order of `own`. */
  const buildShared = (titles: string, list = '', own = '') => {
    const places = build(titles, own);

    return build(titles, list).map((item, index) => ({ ...item, ownPlace: places[index].listPlace }));
  };
  const sharedPage = (props: Props) => page({ canChangeOwnOrder: true, watchlist: shared, ...props });
  it('opens as before while nobody has an order, and asks who a new one is for', () => {
    render(sharedPage({ initialItems: buildShared('ABC') }));

    expect(sortedBy()).toBe('Release date: soonest first');
    expect(offeredOrders()).toEqual(['Make an order…', 'Help me order…']);
    chooseFromMenu('Make an order…');
    expect(document.activeElement?.textContent).toBe('Who is this order for?');
    expect(screen.queryByRole('button', { name: /^Sort and filter/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Everyone on the list You all see it, and anyone can change it.' }))
      .toBeTruthy();

    press('Cancel');
    expect(document.activeElement?.textContent).toMatch(/^Sort and filter/);
    expect(sortedBy()).toBe('Release date: soonest first');
    expect(requests).toEqual([]);
  });

  it('keeps one’s own order apart from the list order', async () => {
    window.history.replaceState(null, '', '/watchlist/list-1?filter=upcoming');
    const { rerender } = render(sharedPage({ initialItems: buildShared('ABC') }));
    chooseFromMenu('Make an order…');
    press('Just me Only you see it. It counts toward everyone’s order.');
    expect(document.activeElement?.textContent).toBe('Change my order');
    press('Move C up');
    press('Move A up');
    press('Move A up');
    await answer(204);
    await answer(204);
    expect(requests.map(({ body, line }) => [line, body])).toEqual([
      ['PUT /api/watchlist/C/own-place?watchlist_id=list-1', { afterItemId: null }],
      ['PUT /api/watchlist/A/own-place?watchlist_id=list-1', { afterItemId: null }],
    ]);
    press('Move C to Not placed yet');
    await answer(204);
    expect(requests[2].line).toBe('DELETE /api/watchlist/C/own-place?watchlist_id=list-1');
    press('Done');

    expect(headings()).toBe('A Not placed yet B C');
    expect(sortedBy()).toBe('My order');
    expect(window.location.search).toBe('');
    expect(offeredOrders()).toEqual(['✓My order Only you see it', 'Make list order', 'Change order', 'Help me order']);

    // The list order comes first once there is one. The own one stays as it was.
    chooseFromMenu('Make list order');
    expect(shown()).toBe('Drag a movie up here, or press its up arrow, to place it. A B C');
    press('Move B up');
    await answer(204);
    expect(requests[3].line).toBe('PUT /api/watchlist/B/place?watchlist_id=list-1');
    press('Done');
    expect(headings()).toBe('B Not placed yet A C');
    expect(offeredOrders().slice(0, 2)).toEqual(['✓List order The same for everyone', 'My order Only you see it']);
    chooseFromMenu('My order');
    expect(headings()).toBe('A Not placed yet B C');
    expect(window.location.search).toBe('?sort=own');

    // What the refresh brings once a second person has an order.
    rerender(sharedPage({
      everyonesOrder: { orderCount: 2, peopleCount: 3 },
      initialItems: buildShared('ABC').map((item) => ({ ...item, everyonesPlace: { C: 1, A: 2 }[item.id] ?? null })),
    }));
    chooseFromMenu('Everyone’s order');
    expect(headings()).toBe('C A Not placed yet B');
    expect(offeredOrders().slice(2)).toEqual([
      '✓Everyone’s order Made from 2 of 3 people’s orders', 'Change order…', 'Help me order…',
    ]);

    rerender(sharedPage({ initialItems: buildShared('ABC') }));
    expect(sortedBy()).toBe('List order');
  });

  it('opens on the list order first, and changes the order on screen without asking', () => {
    render(sharedPage({ initialItems: buildShared('AB', 'BA', 'A') }));
    expect(sortedBy()).toBe('List order');
    chooseFromMenu('Change order');
    expect(document.activeElement?.textContent).toBe('Change list order');
    press('Done');
    chooseFromMenu('My order');
    chooseFromMenu('Change order');
    expect(document.activeElement?.textContent).toBe('Change my order');
    expect(shown()).toBe('A Not placed yet B');
  });

  it.each(['own', 'everyones', 'custom'])('ignores an address that names a missing order: %s', (name) => {
    window.history.replaceState(null, '', `/watchlist/list-1?sort=${name}`);
    const own = name === 'own' ? '' : 'B';
    render(sharedPage({ initialItems: buildShared('AB', '', own) }));

    expect(sortedBy()).toBe(own ? 'My order' : 'Release date: soonest first');
    expect(window.location.search).toBe('');
  });

  it('asks before clearing one’s own order, and leaves the list order', async () => {
    window.history.replaceState(null, '', '/watchlist/list-1?sort=own');
    render(sharedPage({ initialItems: buildShared('AB', 'BA', 'AB') }));
    chooseFromMenu('Change order');
    press('Clear my order');
    expect(screen.getByText(/^Clear my order\? This clears only the order you made for yourself\./)).toBeTruthy();
    expect(requests).toEqual([]);
    press('Clear my order');
    expect(requests[0].line).toBe('DELETE /api/watchlist/own-order?watchlist_id=list-1');
    await answer(204);

    expect(sortedBy()).toBe('List order');
    expect(headings()).toBe('B A');
  });

  it('places all in one’s own order, and drops only that order’s moves when one fails', async () => {
    render(sharedPage({ initialItems: buildShared('AB') }));
    chooseFromMenu('Make an order…');
    press('Just me Only you see it. It counts toward everyone’s order.');
    press('Start with all, soonest first');
    press('Done');
    chooseFromMenu('Make list order');
    press('Move B up');
    expect(requests[0].line).toBe('POST /api/watchlist/own-order?watchlist_id=list-1');
    await answer(403);

    expect(screen.getByRole('alert').textContent).toContain('You can’t keep your own order of this list any more');
    expect(shown()).toBe('B Not placed yet A');
    await answer(204);
    expect(requests[1].line).toBe('PUT /api/watchlist/B/place?watchlist_id=list-1');
    press('Done');
    expect(offeredOrders()).toEqual(['✓List order The same for everyone', 'Make my order', 'Change order', 'Help me order']);
  });

  it.each([
    ['Everyone on the list', 'order', ['A', 'B']],
    ['Just me', 'own-order', ['B', 'A']],
  ])('lets what plays near home into one’s own order, not into the list’s: %s', (answer, path, itemIds) => {
    const [a, b] = buildShared('AB');
    const out = (item: ItemInList, releaseDate: string, status: 'yes' | 'no'): ItemInList => ({
      ...item,
      movie: { ...item.movie, nearHome: { checkedOn: '2026-12-28', status }, releaseDate, theaterStatus: 'playing' },
    });
    render(sharedPage({ initialItems: [out(a, '1988-11-22', 'no'), out(b, '1999-03-31', 'yes')] }));
    chooseFromMenu('Make an order…');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${answer}`) }));
    press('Start with all, soonest first');

    expect(requests[0]).toMatchObject({ body: { itemIds }, line: `POST /api/watchlist/${path}?watchlist_id=list-1` });
  });

  it('doesn’t let what has left only near home into the list’s order', () => {
    const [a, b] = buildShared('AB');
    const old = (item: ItemInList, releaseDate: string, status: 'no' | 'unknown'): ItemInList => ({
      ...item,
      movie: { ...item.movie, nearHome: { checkedOn: null, status }, releaseDate, theaterStatus: 'left' },
    });
    render(sharedPage({ initialItems: [old(a, '1988-11-22', 'unknown'), old(b, '1991-12-11', 'no')] }));
    chooseFromMenu('Make an order…');
    fireEvent.click(screen.getByRole('button', { name: /^Everyone on the list/ }));
    press('Start with all, soonest first');

    expect(requests[0]).toMatchObject({ body: { itemIds: ['B', 'A'] } });
  });

  it('goes straight to one’s own order for someone who can’t change the list’s', () => {
    render(sharedPage({ canChangeOrder: false, initialItems: buildShared('AB', 'BA') }));
    expect(offeredOrders()).toEqual(['✓List order The same for everyone', 'Make my order', 'Help me order']);
    chooseFromMenu('Make my order');
    expect(document.activeElement?.textContent).toBe('Change my order');
  });

  const OWNER_LINE = 'List order Only the owner can change it';

  it('says in the menu why others can’t change the list order', () => {
    const props = { initialItems: buildShared('AB', 'BA', 'AB'), onlyOwnerCanChangeOrder: true };
    const { rerender } = render(sharedPage({ ...props, canChangeOrder: false }));
    expect(offeredOrders()).toContain(`✓${OWNER_LINE}`);
    chooseFromMenu('My order');
    expect(offeredOrders()).toEqual([OWNER_LINE, '✓My order Only you see it', 'Change order', 'Help me order']);

    chooseFromMenu('List order');
    // The owner, and then someone who can't change this list at all.
    rerender(sharedPage(props));
    expect(offeredOrders()[0]).toBe('✓List order The same for everyone');
    rerender(sharedPage({ ...props, canChangeOrder: false, onlyOwnerCanChangeOrder: false }));
    expect(offeredOrders()[0]).toBe('✓List order The same for everyone');
  });

  it('says so when the owner has just kept the order to themselves, and shows the saved one', async () => {
    const { rerender } = render(sharedPage({ initialItems: buildShared('ABC', 'ABC') }));
    chooseFromMenu('Change order');
    press('Move B up');
    press('Move C up');
    await answer(403, { code: 'only_owner_can_change', error: 'Only the list’s owner can change its order.' });

    expect(requests).toHaveLength(1);
    expect(shown()).toBe('A B C');
    expect(refresh).toHaveBeenCalledOnce();
    // What the refresh brings: the owner had moved C too.
    rerender(sharedPage({
      canChangeOrder: false, initialItems: buildShared('ABC', 'CAB'), onlyOwnerCanChangeOrder: true,
    }));
    expect(screen.getByRole('alert').textContent).toBe(
      'The last change wasn’t saved. Only the list’s owner can change the list order now. '
      + 'You can still make an order of your own.',
    );
    expect(headings()).toBe('C A B');
    expect(offeredOrders()).toContain(`✓${OWNER_LINE}`);

    // Allowed again later, the rows stay closed until asked for.
    rerender(sharedPage({ initialItems: buildShared('ABC', 'CAB') }));
    expect(offeredOrders()).toContain('Change order');
  });

  it('tells the owner who can change the list order when only they can', () => {
    render(sharedPage({ initialItems: buildShared('AB'), onlyOwnerCanChangeOrder: true }));
    chooseFromMenu('Make an order…');
    expect(screen.getByRole('button', { name: /only you can change it/ })).toBeTruthy();
  });
});
