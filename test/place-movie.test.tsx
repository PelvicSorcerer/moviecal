// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { SearchPageClient } from '../src/app/search/search-page-client';
import type { ListToPlaceIn } from '../src/lib/watchlist';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';
import {
  buildTmdbSearchResponse, buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary,
} from './support';

const refresh = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/search',
  useRouter: () => ({ refresh, replace: vi.fn() }),
}));

const personal = buildWatchlistSummary({ id: 'mine', name: 'My watchlist' });
const shared = buildWatchlistSummary({ id: 'friday', kind: 'shared', name: 'Friday' });
const NEW = { [TEST_TMDB_IDS.MATRIX]: 'The Matrix', [TEST_TMDB_IDS.INCEPTION]: 'Inception' };

/** What the server answers when a list's orders are read. */
let list: ListToPlaceIn | null;
let requests: string[];
let bodies: unknown[];
/** What it answers to a move, one after another. After these it saves. */
let answers: Array<() => Response>;

const placed = (titles: string, title: string) => (
  titles.includes(title) ? { placedAt: '2026-12-20T00:00:00.000Z', position: titles.indexOf(title), roughly: false } : null
);

/** A list with these movies placed, and the new ones waiting. */
function build(listOrder: string, {
  canChange = true, own = '', watchlist = personal,
}: { canChange?: boolean; own?: string; watchlist?: typeof personal } = {}): ListToPlaceIn {
  const item = (id: string, title: string, tmdbId: number) => ({
    ...buildWatchlistItem({ id, movie: buildWatchlistMovie(undefined, { id: tmdbId, title, tmdbId }) }),
    everyonesPlace: null, listPlace: placed(listOrder, id), ownPlace: placed(own, id),
  });

  return {
    items: [
      ...[...new Set(listOrder + own)].map((title, index) => item(title, title, index + 1)),
      ...Object.entries(NEW).map(([tmdbId, title]) => item(`new-${tmdbId}`, title, Number(tmdbId))),
    ],
    listOrder: { arranged: listOrder !== '', canChange, onlyOwnerCanChange: !canChange },
    ownOrder: { arranged: own !== '', canChange: watchlist.kind === 'shared' },
    watchlist,
  };
}

beforeEach(() => {
  requests = [];
  bodies = [];
  answers = [];
  refresh.mockReset();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.startsWith('/api/movies/search')) {
      return Response.json(buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX, TEST_TMDB_IDS.INCEPTION]));
    }

    requests.push(`${init.method ?? 'GET'} ${url}`);
    if (init.method === 'POST') {
      return Response.json({ created: true, item: { id: `new-${JSON.parse(String(init.body)).tmdb_id}` } });
    }
    if (init.method === 'PUT') {
      bodies.push(JSON.parse(String(init.body)));
      return answers.shift()?.() ?? new Response(null, { status: 204 });
    }
    if (init.method === 'DELETE') return Response.json({ deleted: true });

    return list ? Response.json(list) : Response.json({ error: 'no' }, { status: 500 });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const press = (name: RegExp | string, index = 0) => act(async () => {
  fireEvent.click(screen.getAllByRole('button', { name })[index]);
});
const offer = () => screen.queryByRole('button', { name: 'Place it' });
const heading = () => document.activeElement?.textContent;
const asks = (other: string) => `Which would you rather watch? The Matrix or ${other}?`;

async function open(watchlists = [personal]) {
  render(<SearchPageClient availableWatchlists={watchlists} initialQuery="a" isAuthenticated />);
  await screen.findByRole('heading', { name: 'The Matrix' });
}

/** Searches, and adds The Matrix to the only list. */
async function add(from: ListToPlaceIn | null) {
  list = from;
  await open([from?.watchlist ?? personal]);
  await press(/^Add to/);
}

it('saves the movie first, then asks three questions at most and says where it went', async () => {
  await add(build('ABCDEFGHIJKLMNOPQRSTUVWXYZabcd'));
  expect(requests).toEqual(['POST /api/watchlist', 'GET /api/watchlist/order?watchlist_id=mine']);
  expect(screen.getByText('It’s last for now. A few quick questions can place it.')).toBeTruthy();
  expect(screen.getByText(/^Added to My watchlist\. You can place it/).getAttribute('role')).toBe('status');

  await press('Place it');
  expect(heading()).toBe(asks('P'));
  expect(screen.getByText('Question 1 of 3')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Skip/ })).toBeNull();
  await press('The Matrix');
  expect(heading()).toBe(asks('H'));
  await press('Previous question');
  expect(heading()).toBe(asks('P'));
  await press('The Matrix');
  await press('H');
  expect(heading()).toBe(asks('L'));
  expect(bodies).toEqual([]);
  await press('The Matrix');

  expect(requests[2]).toBe('PUT /api/watchlist/new-603/place?watchlist_id=mine');
  expect(bodies).toEqual([{ afterItemId: 'I', roughly: true }]);
  expect(refresh).toHaveBeenCalled();
});

it('says where the movie went', async () => {
  await add(build('ABC'));
  await press('Place it');
  list = { ...list!, items: list!.items.map((item) => (
    item.id === 'new-603' ? { ...item, listPlace: { placedAt: '', position: 0.5, roughly: false } } : item
  )) };
  await press('The Matrix');
  await press('A');
  expect(heading()).toBe('The Matrix is now after A');
  expect(screen.getByRole('link', { name: 'View list' }).getAttribute('href')).toBe('/watchlist/mine');
  await press('Done');
  expect(offer()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'The Matrix' }));
});

it.each([
  ['I can’t choose', { afterItemId: 'B', roughly: true }],
  ['That’s close enough', { afterItemId: 'A', roughly: true }],
])('can stop at once with "%s"', async (name, body) => {
  await add(build('ABC'));
  await press('Place it');
  await press(name);
  expect(bodies).toEqual([body]);
});

it.each(['Leave it last', 'Cancel'])('leaves the movie last with "%s"', async (name) => {
  await add(build('ABC'));
  if (name === 'Cancel') {
    await press('Place it');
    await press('The Matrix');
  }
  await press(name);
  expect(offer()).toBeNull();
  expect(bodies).toEqual([]);
  expect(screen.getByText('On My watchlist')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'The Matrix' }));
});

it('keeps the movie on the list when its place can’t be saved, and tries again', async () => {
  answers = [() => { throw new TypeError('Failed to fetch'); }];
  await add(build('AB'));
  await press('Place it');
  await press('I can’t choose');
  expect(heading()).toBe('We couldn’t save the place');
  expect(screen.getByText('The Matrix is on the list, and stays last for now.')).toBeTruthy();
  expect(screen.getByText('On My watchlist')).toBeTruthy();
  await press('Try again');
  expect(bodies).toEqual(Array(2).fill({ afterItemId: 'B', roughly: true }));
});

it('says so when the order can’t be changed any more, or the movie is gone', async () => {
  const forbidden = () => Response.json({ code: 'only_owner_can_change', error: 'no' }, { status: 403 });
  answers = [forbidden];
  await add(build('AB', { watchlist: shared }));
  await press('Place it');
  await press('I can’t choose');
  expect(heading()).toBe('We couldn’t place The Matrix');
  expect(screen.getByText('You can’t change this order any more, so it stays last.')).toBeTruthy();
  cleanup();

  answers = [() => new Response(null, { status: 404 })];
  await add(build('AB'));
  await press('Place it');
  list = { ...list!, items: list!.items.filter((item) => item.id !== 'new-603') };
  await press('I can’t choose');
  expect(screen.getByText('It’s no longer on My watchlist, or you’ve marked it as watched.')).toBeTruthy();
});

it.each([
  ['the list order', build('AB', { own: 'BA', watchlist: shared }), /in the list order, which is the same for everyone/, 'place'],
  ['their own order', build('AB', { canChange: false, own: 'BA', watchlist: shared }), /in your own order, which only you see/, 'own-place'],
])('on a shared list names %s, and changes only that one', async (_name, from, text, route) => {
  await add(from);
  expect(screen.getByText(text)).toBeTruthy();
  await press('Place it');
  await press('I can’t choose');
  expect(requests.filter((line) => line.startsWith('PUT')))
    .toEqual([`PUT /api/watchlist/new-603/${route}?watchlist_id=friday`]);
});

it.each([
  ['a list nobody has ordered', build('')],
  ['one placed movie', build('A')],
  ['an order the person can’t change', build('AB', { canChange: false, watchlist: shared })],
  ['a list that can’t be read', null],
])('offers nothing for %s', async (_name, from) => {
  await add(from);
  expect(requests).toHaveLength(2);
  expect(offer()).toBeNull();
  expect(screen.getByText(/^On /)).toBeTruthy();
});

it('offers nothing once the movie is on a second list, or off the list again', async () => {
  list = build('AB');
  await open([personal, shared]);
  await press('Add to a list');
  const tick = (name: string) => act(async () => { fireEvent.click(screen.getByRole('checkbox', { name })); });
  await tick('My watchlist');
  expect(offer()).toBeTruthy();
  await tick('Friday');
  expect(offer()).toBeNull();
  expect(requests.filter((line) => line.startsWith('GET'))).toHaveLength(1);
  await tick('Friday');
  await tick('My watchlist');
  await tick('My watchlist');
  expect(offer()).toBeTruthy();
  await tick('My watchlist');
  expect(offer()).toBeNull();
});

it('moves the offer to the next movie, and takes it away for a new search', async () => {
  await add(build('AB'));
  await press(/^Add to/);
  expect(screen.getAllByRole('button', { name: 'Place it' })).toHaveLength(1);
  expect(offer()!.closest('li')!.textContent).toContain('Inception');
  expect(bodies).toEqual([]);
  await press('Search');
  expect(offer()).toBeNull();
});
