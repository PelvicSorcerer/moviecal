// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import { buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary } from './support';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeEach(() => {
  window.history.replaceState(null, '', '/watchlist/list-1');
  vi.stubGlobal('fetch', vi.fn());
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
      initialItems={build('ABC')}
      watchlist={buildWatchlistSummary({ id: 'list-1' })}
      {...props}
    />
  );
}

const sort = () => screen.getByLabelText<HTMLSelectElement>('Sort movies');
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
});

it('names the order List order on a shared list, and offers it only when there is one', () => {
  const watchlist = buildWatchlistSummary({ id: 'list-1', kind: 'shared' });
  render(page({ initialItems: build('AB', 'BA'), watchlist }));

  expect(headings()).toBe('B A');
  expect(screen.getByRole('option', { name: 'List order' })).toBeTruthy();
  cleanup();
  render(page({}));
  expect(screen.queryByRole('option', { name: 'Custom order' })).toBeNull();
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
