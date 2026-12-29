// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ListsThatCount } from '../src/app/friends/circle/lists-that-count';
import { FriendsPageClient } from '../src/app/friends/friends-page-client';
import type { CircleView, CountableList, MovieInCircles } from '../src/lib/friends';

const router = { push: vi.fn(), refresh: vi.fn() };
const fetchMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => router }));

const member = (id: string, name: string, isYou = false) =>
  ({ id, isYou, joinedAt: '2026-12-27T00:00:00.000Z', name });
const circleFor = (...members: CircleView['members']): CircleView =>
  ({ id: 'circle', isInCharge: true, members, name: 'Film club' });
const inCircle = (lists: CountableList[] | null) => ({ circle: lists });
const [ana, ben, cat] = [member('ana', 'Ana', true), member('ben', 'Ben'), member('cat', 'Cat')];

const movie = (
  tmdbId: number, title: string, releaseDate: string | null = '1999-03-31', memberIds = ['ben'], alreadyKnown = false,
): MovieInCircles => ({
  circles: [{ alreadyKnown, circleId: 'circle', memberIds }],
  movie: {
    id: tmdbId, overview: null, posterPath: null, releaseDate, title, tmdbId,
    theaterStatus: 'unknown',
  },
});
const playing = (shared: MovieInCircles): MovieInCircles =>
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
      accountId="account-1" initialCircles={[circleFor(ana, ben, cat)]} lists={inCircle([])} movies={[]} notice={null} plans={[]}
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
    open({ lists: inCircle([{ ...friday, counts: true }, { ...friday, id: 'other' }]) });
    expect(screen.getByText(/^When a friend wants to see a movie/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose lists to compare' })).toBeTruthy();

    open({ movies: [movie(7, 'From our list', null, ['ben'], true)] });
    expect(screen.getByText(/are all on lists you share/)).toBeTruthy();

    open({ initialCircles: [circleFor(ana)] });
    expect(screen.getByRole('link', { name: 'Invite a friend' }).getAttribute('href')).toBe('/friends/circles/circle');

    open({ lists: inCircle(null), movies: null });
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
    open({ initialCircles: [], lists: {}, movies: undefined });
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
    open({ lists: inCircle([]) });
    expect(question()).toBeNull();
    open({ lists: inCircle(null) });
    expect(question()).toBeNull();

    open({ lists: inCircle([friday]) });
    expect(question()).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose lists' }).getAttribute('href'))
      .toBe('/friends/circles/circle#lists-that-count');
    expect(screen.queryByRole('link', { name: 'Choose lists to compare' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Just My Watchlist' }));
    expect(question()).toBeNull();
    open({ lists: inCircle([friday]) });
    expect(question()).toBeNull();
    open({ accountId: 'account-2', lists: inCircle([friday]) });
    expect(question()).toBeTruthy();
  });

  it('counts a choice made anywhere as an answer', () => {
    open({ lists: inCircle([{ ...friday, counts: true }]) });
    open({ lists: inCircle([friday]) });
    expect(question()).toBeNull();
  });
});

describe('changing which lists count', () => {
  it('answers the question and makes no movie new', async () => {
    open({ lists: inCircle([friday]), movies: [movie(1, 'First')] });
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

    open({ lists: inCircle([friday]), movies: [movie(1, 'First'), movie(2, 'From Friday')] });
    expect(question()).toBeNull();
    expect(marked()).toEqual([]);
    open({ lists: inCircle([friday]), movies: [movie(1, 'First'), movie(2, 'From Friday'), movie(3, 'Third')] });
    expect(marked()).toEqual(['Third']);
  });
});

describe('someone in several circles', () => {
  // Ben is in both, under another id and name in each.
  const [mum, son, jo] = [member('mum', 'Mum', true), member('son', 'Son'), member('jo', 'Jo')];
  const family: CircleView = { id: 'family', isInCharge: false, members: [mum, son, jo], name: 'Family' };
  const both = [circleFor(ana, ben, cat), family];
  /** Who wants it in each circle, by circle id. "known" stands for `alreadyKnown`. */
  const shared = (tmdbId: number, title: string, wanting: Record<string, string[]>): MovieInCircles => ({
    ...movie(tmdbId, title),
    circles: Object.entries(wanting).map(([circleId, ids]) => ({
      alreadyKnown: ids.includes('known'), circleId, memberIds: ids.filter((id) => id !== 'known'),
    })),
  });
  const inBoth = (changes: Parameters<typeof open>[0] = {}) => open({ initialCircles: both, lists: {}, ...changes });
  const asked = () => screen.queryByRole('heading', { name: /^Which lists/ })?.textContent;
  const lines = (title: string) => [...screen.getByRole('link', { name: title }).closest('li')!.querySelectorAll('p')]
    .slice(1).map((line) => line.textContent);
  const dismiss = () => fireEvent.click(screen.getByRole('button', { name: 'Just My Watchlist' }));

  it('shows each movie once, with a line for each circle that has news of it', () => {
    inBoth({
      movies: [
        shared(1, 'Everywhere', { circle: ['ben'], family: ['son', 'jo'] }),
        shared(2, 'Known in one', { circle: ['ben', 'known'], family: ['son'] }),
        shared(3, 'Known in both', { circle: ['ben', 'known'], family: ['son', 'known'] }),
        shared(4, 'In one', { circle: ['ben', 'cat', 'gone'] }),
        shared(5, 'In a circle they left', { left: ['ben'] }),
      ],
    });

    expect(titles().filter((title) => !['Film club', 'Family'].includes(title!)))
      .toEqual(['Everywhere', 'In one', 'Known in one']);
    expect(lines('Everywhere')).toEqual(['Film club: Ben', 'Family: Everyone']);
    expect(lines('Known in one')).toEqual(['Family: Son']);
    expect(lines('In one')).toEqual(['Film club: Everyone']);
    expect(screen.queryByText(/want to see it/)).toBeNull();
  });

  it('marks a movie that is new in any circle, and forgets only a circle they left', () => {
    const [first, second] = [shared(1, 'First', { circle: ['ben'] }), shared(2, 'Second', { family: ['son'] })];
    inBoth({ movies: [first, second] });
    expect(marked()).toEqual([]);
    inBoth({ movies: [shared(1, 'First', { circle: ['ben'], family: ['son'] }), second] });
    expect(marked()).toEqual(['First']);
    inBoth({ movies: [first, second] });

    open({ initialCircles: [both[0]], movies: [first] });
    expect(window.localStorage.getItem('moviecal:friends:account-1')).toBe('{"places":{"ana":{"seen":[1]}}}');
    // Back in the family under another id, where nothing was seen yet.
    const again = { ...family, members: [{ ...mum, id: 'mum-again' }, son] };
    open({ initialCircles: [both[0], again], movies: [first, second, shared(3, 'Third', { circle: ['ben'] })] });
    expect(marked()).toEqual(['Third']);
  });

  it('asks about one circle at a time, and names it', () => {
    const lists = { circle: [friday], family: [friday] };
    inBoth({ lists });
    expect(asked()).toBe('Which lists do you want to compare in Film club?');
    dismiss();
    expect(asked()).toBe('Which lists do you want to compare in Family?');
    expect(screen.getByRole('link', { name: 'Choose lists' }).getAttribute('href'))
      .toBe('/friends/circles/family#lists-that-count');
    expect(screen.getByRole('link', { name: 'Choose lists to compare in Film club' })).toBeTruthy();
    dismiss();
    expect(asked()).toBeUndefined();

    // Leaving one keeps the other's answer.
    open({ initialCircles: [family], lists });
    expect(asked()).toBeUndefined();
    open({ accountId: 'account-2', initialCircles: both, lists: { circle: null, family: [friday] } });
    expect(asked()).toBe('Which lists do you want to compare in Family?');
  });

  it('makes nothing new after a list is turned on in one circle', async () => {
    const [first, second] = [shared(1, 'First', { circle: ['ben'] }), shared(2, 'Second', { family: ['son'] })];
    inBoth({ movies: [first] });
    cleanup();
    render(
      <ListsThatCount
        circlePath="/circles/family" initialLists={[friday]} onGone={vi.fn()}
        place={{ accountId: 'account-1', memberId: 'mum' }}
      />,
    );
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole('switch', { name: 'Friday' }));
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());

    // What a friend added in the other circle meanwhile is still news.
    inBoth({ movies: [first, second, shared(3, 'Third', { circle: ['ben'] })] });
    expect(marked()).toEqual(['Third']);
  });

  it('offers to invite friends to an empty circle beside the other’s movies', () => {
    inBoth({
      initialCircles: [both[0], { ...family, members: [mum] }],
      movies: [shared(1, 'First', { circle: ['ben'] })],
    });
    expect(lines('First')).toEqual(['Film club: Ben']);
    expect(screen.getByText(/^It’s only you in Family so far\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invite a friend to Family' }).getAttribute('href')).toBe('/friends/circles/family');
  });
});

describe('what the browser kept when people had one circle', () => {
  const keep = () => window.localStorage.setItem(
    'moviecal:friends:account-1', '{"answered":true,"memberId":"ana","seen":[1]}',
  );

  it('still counts', () => {
    keep();
    open({ lists: inCircle([friday]), movies: [movie(1, 'First'), movie(2, 'Second')] });
    expect(marked()).toEqual(['Second']);
    expect(question()).toBeNull();
    expect(window.localStorage.getItem('moviecal:friends:account-1'))
      .toBe('{"places":{"ana":{"answered":true,"seen":[1,2]}}}');
  });

  it('goes when it was about a circle they are no longer in', () => {
    keep();
    open({ initialCircles: [circleFor({ ...ana, id: 'ana-again' }, ben)], lists: inCircle([friday]), movies: null });
    expect(question()).toBeTruthy();
    expect(window.localStorage.getItem('moviecal:friends:account-1')).toBe('{"places":{}}');
  });
});
