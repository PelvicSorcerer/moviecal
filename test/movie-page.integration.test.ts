import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { MovieFriends } from '../src/app/movies/[tmdbId]/movie-friends';
import MoviePage, { generateMetadata } from '../src/app/movies/[tmdbId]/page';
import { TEST_TMDB_IDS, TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { clearTMDbResponseCache } from '../src/lib/tmdb/client';
import type { WatchlistRepository } from '../src/lib/watchlist';
import { buildWatchlistRow, createSharedWatchlistReadRepository } from './support';
import { createFriendsWorld } from './support/mocks/friends-world';

const mocks = vi.hoisted(() => ({
  getOptionalPageSession: vi.fn(),
  createSupabaseFriendsRepository: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
  loadTheaterFacts: vi.fn(),
  readHomeZip: vi.fn(),
}));

vi.mock('../src/lib/supabase/area-checks', () => ({ loadTheaterFacts: mocks.loadTheaterFacts }));
vi.mock('../src/lib/supabase/home-zips', () => ({ readHomeZip: mocks.readHomeZip }));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND'); },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('../src/lib/auth/session', () => ({
  getOptionalPageSession: mocks.getOptionalPageSession,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
}));
vi.mock('../src/lib/supabase/friends', () => ({
  createSupabaseFriendsRepository: mocks.createSupabaseFriendsRepository,
}));
vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

const { MATRIX } = TEST_TMDB_IDS;
const { SHARED } = TEST_WATCHLIST_IDS;
const row = buildWatchlistRow(MATRIX, { id: 'shared-matrix' });
const fetchMock = vi.fn();

function signIn(overrides: Partial<WatchlistRepository> = {}) {
  mocks.getOptionalPageSession.mockResolvedValue({
    accessToken: 'access-token', user: { id: TEST_USER_IDS.OWNER },
  });
  mocks.createSupabaseWatchlistRepository.mockReturnValue(createSharedWatchlistReadRepository({
    async findItemByMovieIdForWatchlist(watchlistId) {
      return watchlistId === SHARED ? row : null;
    },
    async findMovieByTmdbId() {
      return row.movie;
    },
    async listWatchedMovies() {
      return { [row.movie!.id]: '2026-12-25T10:00:00+00:00' };
    },
    ...overrides,
  }));
}

const propsFor = (tmdbId: string, from?: string) => ({
  params: Promise.resolve({ tmdbId }),
  searchParams: Promise.resolve({ from }),
});
const renderPage = async (tmdbId = String(MATRIX), from?: string) =>
  renderToStaticMarkup(await MoviePage(propsFor(tmdbId, from)));

beforeEach(() => {
  vi.clearAllMocks();
  clearTMDbResponseCache();
  vi.stubEnv('TMDB_API_KEY', 'test-key');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(async () => Response.json({
    id: MATRIX,
    title: 'The Matrix',
    release_date: '1999-03-31',
    overview: 'A hacker discovers the truth.',
    runtime: 136,
    credits: { cast: [{ name: 'Keanu Reeves', character: 'Neo' }], crew: [] },
  }));
  mocks.getOptionalPageSession.mockResolvedValue(null);
  mocks.loadTheaterFacts.mockResolvedValue({ nearby_theaters: null, theater_check: null });
  mocks.readHomeZip.mockResolvedValue('72712');
});

describe('movie page', () => {
  it('shows a visitor the details, without lists or marks', async () => {
    const markup = await renderPage(undefined, '/search?q=matrix');

    expect(markup).toContain('Keanu Reeves');
    expect(markup).toContain('2h 16m');
    expect(markup).toContain('href="/search?q=matrix"');
    expect(markup).toContain('/sign-in?next=%2Fmovies%2F603%3Ffrom%3D%252Fsearch%253Fq%253Dmatrix');
    expect(markup).not.toMatch(/On your lists|Mark as/);
    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
    expect((await generateMetadata(propsFor(String(MATRIX)))).title).toBe('The Matrix');
  });

  it.each([
    ['its poster', '/matrix.jpg', 'https://image.tmdb.org/t/p/w500/matrix.jpg'],
    ['the site’s own preview without one', null, undefined],
  ])('gives a shared link %s', async (_label, posterPath, expected) => {
    fetchMock.mockImplementation(async () => Response.json({
      id: MATRIX, title: 'The Matrix', poster_path: posterPath, credits: { cast: [], crew: [] },
    }));
    const { openGraph } = await generateMetadata(propsFor(String(MATRIX)));

    expect(openGraph?.images).toEqual(expected && [{ alt: 'Poster for The Matrix', url: expected }]);
    expect(openGraph?.title).toBe(expected && 'The Matrix');
  });

  it('shows someone signed in their lists and mark, and the way back to a list', async () => {
    signIn();
    const markup = await renderPage(undefined, `/watchlist/${SHARED}?show=watched`);

    expect(markup).toContain('On your lists</span><span class="block text-muted">Friday movie night<');
    expect(markup).toContain('Mark as unwatched');
    expect(markup).toContain(`href="/watchlist/${SHARED}?show=watched"`);
  });

  it.each([['signed out', false], ['signed in', true]])(
    'does not lead back to a list that is not theirs when %s',
    async (_label, signedIn) => {
      if (signedIn) signIn();
      const markup = await renderPage(undefined, '/watchlist/somebody-elses');

      expect(markup).not.toContain('href="/watchlist/somebody-elses"');
      expect(markup).toContain('href="/search"');
    },
  );

  it('keeps the details when the lists cannot be read', async () => {
    signIn({ async listWatchlistsForUser() { throw new Error('secret detail'); } });
    const markup = await renderPage();

    expect(markup).toContain('Keanu Reeves');
    expect(markup).toContain('We could not load your watchlists');
    expect(markup).not.toContain('secret detail');
  });

  describe('while it is playing in the US', () => {
    const playNear = (playing: [number, string][] | null) => {
      vi.stubEnv('API_CINEMA_KEY', 'test-key');
      signIn({ async listWatchedMovies() { return {}; } });
      const today = new Date().toISOString();
      mocks.loadTheaterFacts.mockResolvedValue({
        nearby_theaters: playing && {
          complete: { checkedOn: '2020-12-28', showingsOn: '2020-12-29' },
          playing: new Map(playing),
          unmatchedTitles: new Set(),
        },
        theater_check: { checkedAt: today, playingTmdbIds: new Set([MATRIX]), unmatchedTitles: new Set() },
      });
    };

    it('says when it wasn’t found near the home ZIP code', async () => {
      playNear([]);
      const markup = await renderPage();

      expect(markup).toContain('No showtimes found near 72712');
      expect(markup).toContain('Last checked Dec 28, 2020.');
      expect(markup).toContain('>Check showtimes<');
      expect(mocks.readHomeZip).toHaveBeenCalledWith(undefined, TEST_USER_IDS.OWNER);
    });

    it.each<[string, [number, string][] | null, () => void]>([
      ['it plays nearby', [[MATRIX, '2020-12-28']], () => {}],
      ['nothing is known nearby', null, () => {}],
      ['the home ZIP code was just removed', [], () => mocks.readHomeZip.mockResolvedValue(null)],
      ['the home ZIP code can’t be read', [], () => mocks.readHomeZip.mockRejectedValue(new Error('no'))],
    ])('offers showtimes as before when %s', async (_case, playing, arrange) => {
      playNear(playing);
      arrange();
      const markup = await renderPage();

      expect(markup).toContain('>Showtimes<');
      expect(markup).not.toContain('No showtimes found');
    });
  });

  it.each(['abc', '0', '99999999999'])('is not found for the address %s, without asking TMDb', async (id) => {
    await expect(renderPage(id)).rejects.toThrow('NOT_FOUND');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is not found for a movie TMDb does not know', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 404 }));
    await expect(renderPage()).rejects.toThrow('NOT_FOUND');
  });

  it('says so when TMDb cannot answer', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
    const markup = await renderPage();

    expect(markup).toContain('We couldn’t load this movie');
    expect(markup).toContain('Refresh the page');
    expect(markup).toContain('href="/search"');
  });

  it('says to wait when TMDb limits requests', async () => {
    fetchMock.mockImplementation(async () => (
      new Response('{}', { status: 429, headers: { 'retry-after': '0' } })
    ));

    expect(await renderPage()).toContain('Too many movie lookups are happening right now.');
  });
});

describe('the friends on a movie page', () => {
  const ANA = TEST_USER_IDS.OWNER;
  const session = { accessToken: 'access-token', user: { id: ANA } };
  const renderBox = async () => renderToStaticMarkup(await MovieFriends({
    movie: { releaseDate: '1999-03-31', title: 'The Matrix', tmdbId: MATRIX },
    session: session as Parameters<typeof MovieFriends>[0]['session'],
  }));

  async function circleOfTwo() {
    const world = createFriendsWorld();
    await world.repositoryFor(ANA).createCircle('Film club', 'Ana');
    await world.repositoryFor(ANA).rotateInviteLink(world.circleIdOf(ANA), 'hash');
    await world.repositoryFor('ben').joinCircle('hash', 'Ben');
    mocks.createSupabaseFriendsRepository.mockReturnValue(world.repositoryFor(ANA));

    return world;
  }

  it('names who wants to see it, also when a list both count is all they share', async () => {
    signIn();
    const world = await circleOfTwo();
    expect(await renderBox()).toBe('');

    const list = world.addSharedList('Friday', [ANA, 'ben'], [row.movie!.id]);
    await world.repositoryFor(ANA).setListCounts(world.circleIdOf(ANA), list, true);
    await world.repositoryFor('ben').setListCounts(world.circleIdOf('ben'), list, true);
    expect(await renderBox()).toMatch(/Friends who want to see it<.*>Ben</);
    expect(await renderBox()).not.toContain('Film club');
  });

  it('has a row for each circle with a friend who wants to see it', async () => {
    signIn();
    const world = await circleOfTwo();
    const ana = world.repositoryFor(ANA);
    const club = world.circleIdOf(ANA);
    const family = await ana.createAnotherCircle('Family', 'Mum');
    await ana.rotateInviteLink(family, 'family-hash');
    await world.repositoryFor('ben').joinAnotherCircle('family-hash', 'Son');
    await world.repositoryFor('dad').joinAnotherCircle('family-hash', 'Dad');
    const list = world.addSharedList('Friday', [ANA, 'ben', 'dad'], [row.movie!.id]);
    const count = async (userId: string, circleId: string) =>
      world.repositoryFor(userId).setListCounts(circleId, list, true);

    for (const userId of [ANA, 'ben', 'dad']) await count(userId, family);
    // Only in the second circle: it is named, and the first isn't there.
    expect(await renderBox()).toMatch(/<li[^>]*>.*>Family<.*>Son, Dad<.*Plan a time/);
    expect(await renderBox()).not.toContain('Film club');

    for (const userId of [ANA, 'ben']) await count(userId, club);
    const rows = (await renderBox()).split('<li').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/>Film club<.*>Ben</);
    expect(rows[0]).not.toMatch(/Son|Dad/);
    expect(rows[1]).toMatch(/>Family<.*>Son, Dad</);

    // The list of circles can't be read a moment later.
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const listOwnCircles = vi.fn(ana.listOwnCircles).mockImplementationOnce(ana.listOwnCircles)
      .mockRejectedValue(new Error('secret detail'));
    mocks.createSupabaseFriendsRepository.mockReturnValue({ ...ana, listOwnCircles });
    expect(await renderBox()).toBe('');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail');
    log.mockRestore();
  });

  it('is left out for someone in no circle, and when it can’t be read', async () => {
    signIn();
    mocks.createSupabaseFriendsRepository.mockReturnValue(createFriendsWorld().repositoryFor(ANA));
    expect(await renderBox()).toBe('');

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.createSupabaseFriendsRepository.mockImplementation(() => { throw new Error('secret detail'); });
    expect(await renderBox()).toBe('');
    expect(await renderPage()).toContain('Mark as unwatched');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret detail');
    log.mockRestore();
  });

  it('doesn’t hold up the page, and isn’t looked up for a visitor', async () => {
    await renderPage();
    expect(mocks.createSupabaseFriendsRepository).not.toHaveBeenCalled();

    signIn();
    mocks.createSupabaseFriendsRepository.mockReturnValue({ listOwnCircles: () => new Promise(() => {}) });
    expect(await renderPage()).toContain('Keanu Reeves');
  });
});
