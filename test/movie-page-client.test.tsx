// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { MoviePageClient, type MovieStanding } from '../src/app/movies/[tmdbId]/movie-page-client';
import { toLocalDate } from '../src/lib/local-date';
import { readShowtimesDates } from '../src/lib/showtimes/dates';
import { buildWatchlistSummary } from './support';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const personal = buildWatchlistSummary({ id: 'mine', name: 'My watchlist' });
const shared = buildWatchlistSummary({ id: 'friday', kind: 'shared', name: 'Friday' });
const viewOnly = buildWatchlistSummary({ canEdit: false, id: 'picks', kind: 'shared', name: 'Picks' });
const WATCHED_AT = '2026-12-23T18:00:00.000Z';

type PageMovie = Parameters<typeof MoviePageClient>[0]['movie'];

const oldMovie: PageMovie = {
  cast: [
    { character: 'Neo', name: 'Keanu Reeves', profilePath: '/keanu.jpg' },
    { character: null, name: 'Carrie-Anne Moss', profilePath: null },
  ],
  directors: ['Lana Wachowski', 'Lilly Wachowski'],
  genres: ['Action', 'Science Fiction'],
  imdbId: 'tt0133093',
  overview: 'A hacker discovers the truth.',
  posterPath: '/matrix.jpg',
  releaseDate: '1999-03-31',
  runtimeMinutes: 136,
  showtimesDates: { from: '1999-03-01', until: '1999-06-29' },
  theaterStatus: 'left',
  title: 'The Matrix',
  tmdbId: 603,
  trailerUrl: 'https://www.youtube.com/watch?v=vKQi3bBA1y8',
};
const outToday = toLocalDate(new Date());
const newMovie: PageMovie = {
  ...oldMovie,
  releaseDate: outToday,
  showtimesDates: readShowtimesDates(outToday, null),
  theaterStatus: 'unknown',
};
const streamingMovie = { ...newMovie, showtimesDates: null };

const playingElsewhere: PageMovie = { ...newMovie, theaterStatus: 'playing' };

function show(
  standing: Partial<MovieStanding> | 'unavailable' | null,
  movie: PageMovie = oldMovie,
  showtimesEnabled = true,
  notNearHome: Parameters<typeof MoviePageClient>[0]['notNearHome'] = undefined,
) {
  render(
    <MoviePageClient
      back={{ href: '/search?q=matrix', label: 'Search' }}
      movie={movie}
      notNearHome={notNearHome}
      showtimesEnabled={showtimesEnabled}
      signInHref="/sign-in?next=%2Fmovies%2F603"
      standing={standing && standing !== 'unavailable'
        ? { itemIds: {}, watchedAt: null, watchlists: [personal, shared], ...standing }
        : standing}
    />,
  );
}

const respond = (body: object, status = 200) =>
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(body, { status }));
const primary = () => [...document.querySelectorAll('.bg-accent')].map((element) => element.textContent);
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('what a movie page shows', () => {
  it('shows the details, the people and the links', () => {
    show({});

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('The Matrix');
    expect(screen.getByText('Mar 31, 1999 · 2h 16m · Action, Science Fiction')).toBeTruthy();
    expect(screen.getByText('A hacker discovers the truth.')).toBeTruthy();
    expect(screen.getByText('Neo')).toBeTruthy();
    expect(screen.getByText('Directed by Lana Wachowski, Lilly Wachowski')).toBeTruthy();
    expect(document.querySelector('img[src$="/w185/keanu.jpg"]')).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Trailer/ }).getAttribute('href')).toBe(oldMovie.trailerUrl);
    expect(screen.getByRole('link', { name: /^IMDb/ }).getAttribute('href'))
      .toBe('https://www.imdb.com/title/tt0133093/');
    expect(screen.getByRole('link', { name: /^Letterboxd/ }).getAttribute('href'))
      .toBe('https://letterboxd.com/tmdb/603');
    expect(screen.getByRole('link', { name: 'Search' }).getAttribute('href')).toBe('/search?q=matrix');
  });

  it('leaves out what is not known, except the overview', () => {
    show({}, {
      ...oldMovie, cast: [], directors: [], genres: [], imdbId: null, overview: null,
      posterPath: null, releaseDate: null, runtimeMinutes: null, trailerUrl: null,
    });

    expect(screen.getByText('No overview yet.')).toBeTruthy();
    expect(screen.queryByText(/TBA|Directed by/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Cast' })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Trailer/ })).toBeNull();
    expect(screen.getByRole('link', { name: /^IMDb/ }).getAttribute('href'))
      .toBe('/api/movies/imdb/603?title=The%20Matrix');
  });
});

describe('the main button', () => {
  it.each<[string, Parameters<typeof show>, string[]]>([
    ['Showtimes when it may be in theaters', [{ itemIds: { mine: 'a' } }, newMovie], ['Showtimes']],
    ['Showtimes even when it is on no list', [{}, newMovie], ['Showtimes']],
    ['the list button when it is on no list', [{}], ['Add to a list']],
    ['the only list by name', [{ watchlists: [personal] }], ['Add to My watchlist']],
    ['nothing when it is on a list and out of theaters', [{ itemIds: { mine: 'a' } }], []],
    ['the list button when it is only streaming', [{}, streamingMovie], ['Add to a list']],
    ['the list button without a showtimes source', [{}, newMovie, false], ['Add to a list']],
    ['signing in for a visitor', [null, newMovie], ['Sign in to add']],
  ])('is %s', (_case, args, expected) => {
    show(...args);
    expect(primary()).toEqual(expected);
  });

  it('is Letterboxd once watched, even in theaters', () => {
    show({ itemIds: { mine: 'a' }, watchedAt: WATCHED_AT }, newMovie);

    expect(primary()).toEqual(['Rate on Letterboxd (The Matrix, opens in a new tab)']);
    expect(screen.queryByRole('button', { name: 'Showtimes' })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Letterboxd/ })).toBeNull();
    expect(screen.getByText('Dec 23, 2026')).toBeTruthy();
  });
});

describe('a movie that isn’t playing near home', () => {
  const notNearHome = { checkedOn: '2020-12-28', zip: '72712' };

  it('says so, and leads to a lookup in one tap', async () => {
    show({}, playingElsewhere, true, notNearHome);

    expect(screen.getByText('No showtimes found near 72712')).toBeTruthy();
    expect(screen.getByText('Last checked Dec 28, 2020. It is playing elsewhere in the US.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Showtimes' })).toBeNull();
    expect(primary()).toEqual(['Add to a list']);
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockImplementation(async (url) => Response.json(
      url === '/api/home-zip' ? { zip: '72712' } : { sources: [{ source: 'amc', status: 'ok', theaters: [] }] },
    ));
    const check = button('Check showtimes');
    check.focus();
    fireEvent.click(check);
    expect(await screen.findByRole('button', { name: 'Use another ZIP' })).toBeTruthy();
    expect(button('Use my current location')).toBeTruthy();
    expect(document.activeElement).toBe(button('Hide showtimes'));
  });

  it('never names a day ahead of the visitor’s', () => {
    show({}, playingElsewhere, true, { ...notNearHome, checkedOn: '2999-01-01' });
    expect(screen.getByText('Last checked today. It is playing elsewhere in the US.')).toBeTruthy();
  });

  it.each<[string, Parameters<typeof show>]>([
    ['once it is watched', [
      { itemIds: { mine: 'a' }, watchedAt: WATCHED_AT }, playingElsewhere, true, notNearHome,
    ]],
    ['without a showtimes source', [{}, playingElsewhere, false, notNearHome]],
    ['when it isn’t known', [{}, playingElsewhere, true, null]],
  ])('says nothing %s', (_case, args) => {
    show(...args);
    expect(screen.queryByText(/No showtimes found/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check showtimes' })).toBeNull();
  });
});

describe('the watched mark and lists', () => {
  it('shows neither to a visitor', () => {
    show(null);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('On your lists')).toBeNull();
  });

  it('says so when the lists could not be loaded', () => {
    show('unavailable');
    expect(screen.getByText(/We could not load your watchlists/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Sign in to add' })).toBeNull();
  });

  it('hides a mark while the movie is on no list', () => {
    show({ watchedAt: WATCHED_AT });
    expect(screen.queryByText('Watched')).toBeNull();
    expect(primary()).toEqual(['Add to a list']);
  });

  it('marks a movie watched and back, through a list the person can only view', async () => {
    show({ itemIds: { picks: 'item 1' }, watchlists: [personal, viewOnly] });
    respond({ watchedAt: WATCHED_AT });
    fireEvent.click(button('Mark as watched'));
    fireEvent.click(button('Saving…'));

    await screen.findByRole('button', { name: 'Mark as unwatched' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/watchlist/item%201/watched?watchlist_id=picks', { method: 'PUT' },
    );
    expect(primary()).toHaveLength(1);
    expect(refresh).toHaveBeenCalled();

    respond({ watchedAt: null });
    fireEvent.click(button('Mark as unwatched'));
    await screen.findByRole('button', { name: 'Mark as watched' });
    expect(fetch).toHaveBeenLastCalledWith(expect.any(String), { method: 'DELETE' });
    expect(screen.getByText('Not watched yet')).toBeTruthy();
  });

  it('keeps the old mark and says so when saving fails', async () => {
    show({ itemIds: { mine: 'a' } });
    respond({}, 500);
    fireEvent.click(button('Mark as watched'));

    expect((await screen.findByRole('alert')).textContent).toBe('We couldn’t save that. Try again.');
    expect(button('Mark as watched')).toBeTruthy();
  });

  it('adds to and leaves lists without moving the focus', async () => {
    show({});
    fireEvent.click(button('Add to a list'));
    const friday = screen.getByRole('checkbox', { name: 'Friday' }) as HTMLInputElement;
    friday.focus();
    respond({ item: { id: 'new' } }, 201);
    fireEvent.click(friday);

    expect(await screen.findByText('On your lists')).toBeTruthy();
    expect(document.activeElement).toBe(friday);

    // The mark goes through the item that was just added.
    respond({ watchedAt: WATCHED_AT });
    fireEvent.click(button('Mark as watched'));
    await screen.findByRole('button', { name: 'Mark as unwatched' });
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/watchlist/new/watched?watchlist_id=friday', { method: 'PUT' },
    );

    respond({ deleted: true });
    fireEvent.click(friday);
    await waitFor(() => expect(screen.queryByText('On your lists')).toBeNull());
    expect(document.activeElement).toBe(friday);
  });
});
