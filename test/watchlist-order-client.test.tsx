// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import { buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary } from './support';

const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

/** Requests the page made and hasn't had an answer to yet. */
let requests: Array<{ answer(status: number): void; body: unknown; fail(): void; line: string }>;

beforeEach(() => {
  requests = [];
  refresh.mockReset();
  window.history.replaceState(null, '', '/watchlist/list-1');
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => new Promise((resolve, reject) => {
    requests.push({
      answer: (status) => resolve(new Response(null, { status })),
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

const sort = () => screen.getByLabelText<HTMLSelectElement>('Sort movies');
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const answer = (status: number) => act(async () => requests[requests.length - 1].answer(status));
/** The movies and headings on screen, from the first movie row on. */
const shown = () => screen.getAllByRole('listitem')
  .map((row) => row.querySelector('p,h3,h4')?.textContent).join(' ');
const headings = () => screen.getAllByRole('heading').map((heading) => heading.textContent).slice(2).join(' ');

it('opens an arranged list in its order, with the rest under Not placed yet', () => {
  render(page({ initialItems: build('ABCD', 'CA') }));

  expect(sort().value).toBe('custom');
  expect(headings()).toBe('C A Not placed yet B D');
  expect(window.location.search).toBe('');

  fireEvent.change(sort(), { target: { value: 'release-soonest' } });
  expect(headings()).toBe('Left theaters A B C D');
  expect(window.location.search).toBe('?sort=release-soonest');
});

it('keeps the sort an address names, also on an arranged list', () => {
  window.history.replaceState(null, '', '/watchlist/list-1?sort=release-soonest');
  render(page({ initialItems: build('AB', 'AB') }));

  expect(sort().value).toBe('release-soonest');
  expect(window.location.search).toBe('?sort=release-soonest');
});

it('opens a list nobody arranged on soonest first, also when the address names its order', () => {
  window.history.replaceState(null, '', '/watchlist/list-1?sort=custom');
  render(page({}));

  expect(sort().value).toBe('release-soonest');
  expect(window.location.search).toBe('');
  expect(screen.queryByRole('button', { name: 'Change order' })).toBeNull();
});

it('shows the order without a way to change it to someone who can’t', () => {
  render(page({ canChangeOrder: false, initialItems: build('AB', 'BA') }));

  expect(headings()).toBe('B A');
  expect(screen.queryByRole('button', { name: 'Change order' })).toBeNull();
  cleanup();
  render(page({ canChangeOrder: false }));
  expect(screen.queryByRole('option', { name: 'Custom order' })).toBeNull();
});

it('starts arranging when custom order is first chosen, and saves one move at a time', async () => {
  window.history.replaceState(null, '', '/watchlist/list-1?filter=released');
  render(page({}));
  fireEvent.change(sort(), { target: { value: 'custom' } });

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
  expect(sort().value).toBe('custom');
  expect(headings()).toBe('C Not placed yet A B');
  expect(window.location.search).toBe('');
});

it('sends only the last of several moves of one movie that are still waiting', async () => {
  render(page({ initialItems: build('ABCD', 'ABCD') }));
  press('Change order');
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
  fireEvent.change(sort(), { target: { value: 'custom' } });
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
  press('Change order');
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
  press('Change order');
  press('Move B up');
  await act(async () => requests[0].fail());

  expect(shown()).toBe('A B');
  expect(screen.getByRole('alert').textContent).toContain('Check your connection');
  expect(refresh).not.toHaveBeenCalled();
});

it('doesn’t let other people’s moves shift the rows after a refresh', () => {
  const { rerender } = render(page({ initialItems: build('AB', 'AB') }));
  press('Change order');
  rerender(page({ initialItems: build('AB', 'BA') }));
  expect(shown()).toBe('A B');
});

it('asks before clearing the order for everyone on a shared list', async () => {
  const shared = buildWatchlistSummary({ id: 'list-1', kind: 'shared' });
  render(page({ initialItems: build('AB', 'BA'), watchlist: shared }));

  expect(screen.getByRole('option', { name: 'List order' })).toBeTruthy();
  press('Change order');
  press('Clear list order');
  expect(screen.getByText(/^Clear the list order for everyone\?/)).toBeTruthy();
  expect(requests).toEqual([]);
  press('Clear list order');
  expect(requests[0].line).toBe('DELETE /api/watchlist/order?watchlist_id=list-1');
  await answer(204);

  expect(sort().value).toBe('release-soonest');
  expect(headings()).toBe('Left theaters A B');
});

it('arranges only while the filter is All, and says why', () => {
  render(page({ initialItems: build('AB', 'BA') }));
  fireEvent.change(screen.getByLabelText('Filter movies'), { target: { value: 'upcoming' } });

  expect(headings()).toBe('B A');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Change order' }).disabled).toBe(true);
  expect(screen.getByText('Choose All to move movies.')).toBeTruthy();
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
