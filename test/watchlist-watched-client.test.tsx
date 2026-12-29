// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import type { WatchedMovies } from '../src/lib/watchlist';
import { buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary } from './support';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const matrix = buildWatchlistItem({
  id: 'matrix', addedAt: '2026-06-02T12:00:00.000Z', movie: buildWatchlistMovie(undefined, { id: 1, title: 'The Matrix', tmdbId: 603 }),
});
const heat = buildWatchlistItem({
  id: 'heat', addedAt: '2026-06-01T12:00:00.000Z', movie: buildWatchlistMovie(undefined, { id: 2, title: 'Heat', tmdbId: 949 }),
});
const WATCHED_AT = '2026-12-20T12:00:00+00:00';

function renderDetail(initialWatched: WatchedMovies = {}, canEdit = true) {
  return render(
    <WatchlistDetailClient
      initialItems={[matrix, heat]}
      initialWatched={initialWatched}
      watchlist={buildWatchlistSummary({ canEdit, id: 'list-1', kind: 'shared', name: 'Friday' })}
    />,
  );
}

function renderPersonal(initialWatched: WatchedMovies = {}) {
  return render(
    <WatchlistDetailClient
      initialItems={[matrix, heat]}
      initialWatched={initialWatched}
      watchlist={buildWatchlistSummary({ id: 'list-1' })}
    />,
  );
}

function respond(watchedAt: string | null, status = 200) {
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response(JSON.stringify({ id: 'x', watchedAt }), { status }),
  );
}

const movieTitles = () =>
  screen.queryAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
const rateLinks = () =>
  screen.queryAllByRole('link', { name: /^Rate on Letterboxd/ }).map((link) => link.getAttribute('href'));
const press = (name: string | RegExp, index = 0) =>
  fireEvent.click(screen.getAllByRole('button', { name })[index]);

describe.each([
  ['shared', renderDetail],
  ['personal', renderPersonal],
] as const)('watched movies on a %s list', (_page, renderPage) => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    // These movies are old, and the default sort leaves old movies out.
    window.history.replaceState(null, '', '/watchlist?sort=added-newest');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows only movies still to watch, and the watched ones behind the switch', () => {
    renderPage({ 1: WATCHED_AT });

    expect(movieTitles()).toEqual(['Heat']);
    expect(screen.getByRole('button', { name: 'To watch (1)' }).getAttribute('aria-pressed')).toBe('true');

    press('Watched (1)');
    expect(movieTitles()).toEqual(['The Matrix']);
    expect(screen.getByText('Watched', { exact: true })).toBeTruthy();
    expect(window.location.search).toBe('?sort=added-newest&show=watched');
  });

  it('confirms in place, then undoes and gives the focus back', async () => {
    renderPage();
    respond(WATCHED_AT);
    press('Mark as watched');

    const undo = await screen.findByRole('button', { name: 'Undo' });
    const confirmation = undo.closest('li')!;

    expect(fetch).toHaveBeenLastCalledWith(
      '/api/watchlist/matrix/watched?watchlist_id=list-1', { method: 'PUT' },
    );
    expect(confirmation.textContent).toContain('Marked The Matrix as watched.');
    expect(confirmation.nextElementSibling?.textContent).toContain('Heat');
    expect(document.activeElement).toBe(confirmation);
    expect(screen.getByRole('button', { name: 'Watched (1)' })).toBeTruthy();

    respond(null);
    fireEvent.click(undo);
    await screen.findByRole('heading', { name: 'The Matrix' });
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/watchlist/matrix/watched?watchlist_id=list-1', { method: 'DELETE' },
    );
    expect(movieTitles()).toEqual(['The Matrix', 'Heat']);
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Mark as watched' })[0]);
  });

  it('offers Letterboxd only once a movie is saved as watched', async () => {
    renderPage();
    expect(rateLinks()).toEqual([]);

    respond(null, 500);
    press('Mark as watched');
    await screen.findByRole('alert');
    expect(rateLinks()).toEqual([]);

    respond(WATCHED_AT);
    press('Mark as watched');
    const undo = await screen.findByRole('button', { name: 'Undo' });
    expect(rateLinks()).toEqual(['https://letterboxd.com/tmdb/603']);
    expect(undo.closest('li')!.querySelector('a')?.getAttribute('target')).toBe('_blank');

    respond(null);
    fireEvent.click(undo);
    await screen.findByRole('heading', { name: 'The Matrix' });
    expect(rateLinks()).toEqual([]);
  });

  it('opens each movie\'s page, which leads back to the view on screen', () => {
    renderPage({ 1: WATCHED_AT });
    expect(screen.getByRole('link', { name: 'Heat' }).getAttribute('href'))
      .toBe('/movies/949?from=%2Fwatchlist%2Flist-1%3Fsort%3Dadded-newest');
    press('Watched (1)');
    expect(screen.getByRole('link', { name: 'The Matrix' }).getAttribute('href'))
      .toBe('/movies/603?from=%2Fwatchlist%2Flist-1%3Fshow%3Dwatched%26sort%3Dadded-newest');
    // The page has the links the row used to carry.
    expect(rateLinks()).toEqual([]);
  });

  it('drops the confirmation once the view changes', async () => {
    renderPage();
    respond(WATCHED_AT);
    press('Mark as watched');
    await screen.findByRole('button', { name: 'Undo' });

    press('Watched (1)');
    expect(movieTitles()).toEqual(['The Matrix']);
    press('To watch (1)');
    expect(movieTitles()).toEqual(['Heat']);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('lists the most recently watched first and moves a movie back', async () => {
    window.history.replaceState(null, '', '/watchlist?show=watched');
    renderPage({ 1: WATCHED_AT, 2: '2026-12-22T12:00:00+00:00' });
    expect(movieTitles()).toEqual(['Heat', 'The Matrix']);

    respond(null);
    press('Mark as unwatched');
    expect((await screen.findByText(/back to To watch/)).textContent)
      .toBe('Moved Heat back to To watch.');
    expect(screen.getByRole('button', { name: 'To watch (1)' })).toBeTruthy();
  });

  it.each([
    [500, 'We couldn’t save that for The Matrix. Try again.'],
    [404, 'The Matrix is no longer on this list. Refresh the page to see the latest.'],
  ])('keeps the movie and says so on a %i', async (status, message) => {
    renderPage();
    respond(null, status);
    press('Mark as watched');

    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(movieTitles()).toEqual(['The Matrix', 'Heat']);
  });

  it('explains each empty view', () => {
    renderPage({ 1: WATCHED_AT, 2: WATCHED_AT });
    expect(screen.getByRole('heading', { name: 'You’ve watched everything here' })).toBeTruthy();
    cleanup();

    renderPage();
    press('Watched (0)');
    expect(screen.getByRole('heading', { name: 'Nothing watched yet' })).toBeTruthy();
  });
});

it('lets a view-only member mark movies, and says the marks are private', () => {
  window.history.replaceState(null, '', '/watchlist/list-1?sort=added-newest');
  renderDetail({}, false);

  expect(screen.getAllByRole('button', { name: 'Mark as watched' })).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  expect(screen.queryByText('Only you can see what you’ve watched.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Watched/ }));
  expect(screen.getByText('Only you can see what you’ve watched.')).toBeTruthy();
});
