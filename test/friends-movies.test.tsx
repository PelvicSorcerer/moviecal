// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ListsThatCount } from '../src/app/friends/circle/lists-that-count';
import { FriendsPageClient } from '../src/app/friends/friends-page-client';
import type { CircleView, SharedMovie } from '../src/lib/friends';

const router = { push: vi.fn(), refresh: vi.fn() };
const fetchMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => router }));

const member = (id: string, name: string, isYou = false) =>
  ({ id, isYou, joinedAt: '2026-12-27T00:00:00.000Z', name });
const circleFor = (...members: CircleView['members']): CircleView =>
  ({ id: 'circle', isInCharge: true, members, name: 'Film club' });
const [ana, ben, cat] = [member('ana', 'Ana', true), member('ben', 'Ben'), member('cat', 'Cat')];

const movie = (
  tmdbId: number, title: string, releaseDate: string | null = '1999-03-31', memberIds = ['ben'], alreadyKnown = false,
): SharedMovie => ({
  alreadyKnown,
  memberIds,
  movie: {
    id: tmdbId, overview: null, posterPath: null, releaseDate, title, tmdbId,
    theaterStatus: 'unknown',
  },
});
const playing = (shared: SharedMovie): SharedMovie =>
  ({ ...shared, movie: { ...shared.movie, theaterStatus: 'playing' } });
const friday = { counts: false, id: 'friday', name: 'Friday' };

const titles = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
const marked = () => screen.queryAllByText('New')
  .map((badge) => badge.closest('li')!.querySelector('h3')!.textContent);
const question = () => screen.queryByRole('heading', { name: 'Which lists do you want to compare with your circle’s?' });

/** Opens the Friends page as if anew. */
function open(changes: Partial<Parameters<typeof FriendsPageClient>[0]> = {}) {
  cleanup();
  render(
    <FriendsPageClient
      accountId="account-1" initialCircles={[circleFor(ana, ben, cat)]} lists={[]} movies={[]} notice={null} plans={[]}
      {...changes}
    />,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('movies in common', () => {
  it('shows them in the app’s order, with who wants to see each', () => {
    open({
      movies: [
        movie(1, 'Old'), movie(2, 'Undated', null), playing(movie(3, 'Later', '2099-02-01', ['ben', 'cat'])),
        movie(4, 'Sooner', '2099-01-01', ['cat']), playing(movie(5, 'Re-released', '1994-06-24')), movie(6, 'Newer', '2005-01-01'),
        movie(7, 'From our list', '2099-01-01', ['ben'], true), movie(8, 'Someone gone', '2099-01-01', ['dan']),
      ],
    });

    // Unknown is not "in theaters", and tickets on sale early don't make a movie out yet.
    expect(titles()).toEqual(['Re-released', 'Sooner', 'Later', 'Newer', 'Old', 'Undated']);
    expect(screen.getByText('In theaters now')).toBeTruthy();
    expect(screen.getByText('Everyone wants to see it')).toBeTruthy();
    expect(screen.getByText('You and Cat want to see it')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Old' }).getAttribute('href')).toBe('/movies/1?from=%2Ffriends');
  });

  it('says why there are none, or that they couldn’t be loaded', () => {
    open({ lists: [{ ...friday, counts: true }, { ...friday, id: 'other' }] });
    expect(screen.getByText(/^When a friend wants to see a movie/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose lists to compare' })).toBeTruthy();

    open({ movies: [movie(7, 'From our list', null, ['ben'], true)] });
    expect(screen.getByText(/are all on lists you share/)).toBeTruthy();

    open({ initialCircles: [circleFor(ana)] });
    expect(screen.getByRole('link', { name: 'Invite a friend' }).getAttribute('href')).toBe('/friends/circles/circle');

    open({ lists: null, movies: null });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(router.refresh).toHaveBeenCalledOnce();
  });

  it('marks movies that weren’t there the last time, once, for each account', () => {
    const [first, second] = [movie(1, 'First'), movie(2, 'Second')];
    open({ movies: [first] });
    expect(marked()).toEqual([]);

    open({ movies: null });
    open({ movies: [first, second, movie(3, 'Known', null, ['ben'], true)] });
    expect(marked()).toEqual(['Second']);
    open({ movies: [first, second] });
    expect(marked()).toEqual([]);

    // Someone else in this browser has their own marks.
    open({ accountId: 'account-2', movies: [first] });
    open({ accountId: 'account-2', movies: [first, second] });
    expect(marked()).toEqual(['Second']);
  });

  it('forgets everything once the person is in no circle, or in another', () => {
    open({ movies: [movie(1, 'First')] });
    open({ initialCircles: [], lists: undefined, movies: undefined });
    expect(window.localStorage).toHaveLength(0);

    open({ movies: [movie(1, 'First')] });
    open({ initialCircles: [circleFor({ ...ana, id: 'ana-again' }, ben)], movies: [movie(2, 'Second')] });
    expect(marked()).toEqual([]);
  });

  it('works in a browser that keeps nothing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('off'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('off'); });
    open({ accountId: 'account-3', movies: [movie(1, 'First')] });
    open({ accountId: 'account-3', movies: [movie(1, 'First'), movie(2, 'Second')] });
    expect(marked()).toEqual(['Second']);
    vi.restoreAllMocks();
  });
});

describe('the question about lists', () => {
  it('shows only to someone with shared lists that all don’t count, until it is answered', () => {
    open({ lists: [] });
    expect(question()).toBeNull();
    open({ lists: null });
    expect(question()).toBeNull();

    open({ lists: [friday] });
    expect(question()).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose lists' }).getAttribute('href'))
      .toBe('/friends/circles/circle#lists-that-count');
    expect(screen.queryByRole('link', { name: 'Choose lists to compare' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Just My Watchlist' }));
    expect(question()).toBeNull();
    open({ lists: [friday] });
    expect(question()).toBeNull();
    open({ accountId: 'account-2', lists: [friday] });
    expect(question()).toBeTruthy();
  });

  it('counts a choice made anywhere as an answer', () => {
    open({ lists: [{ ...friday, counts: true }] });
    open({ lists: [friday] });
    expect(question()).toBeNull();
  });
});

describe('changing which lists count', () => {
  it('answers the question and makes no movie new', async () => {
    open({ lists: [friday], movies: [movie(1, 'First')] });
    cleanup();
    render(
      <ListsThatCount
        circlePath="/circles/circle" initialLists={[friday]} onGone={vi.fn()}
        place={{ accountId: 'account-1', memberId: 'ana' }}
      />,
    );
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole('switch', { name: 'Friday' }));
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());

    open({ lists: [friday], movies: [movie(1, 'First'), movie(2, 'From Friday')] });
    expect(question()).toBeNull();
    expect(marked()).toEqual([]);
    open({ lists: [friday], movies: [movie(1, 'First'), movie(2, 'From Friday'), movie(3, 'Third')] });
    expect(marked()).toEqual(['Third']);
  });
});
