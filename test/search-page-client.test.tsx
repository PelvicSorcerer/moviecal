// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SearchPageClient } from '../src/app/search/search-page-client';
import { TEST_TMDB_IDS } from '../src/lib/test-data/catalog';
import {
  buildNormalizedMovieSummary,
  buildTmdbSearchResponse,
  buildWatchlistSummary,
} from './support';

vi.mock('next/navigation', () => ({
  usePathname: () => '/search',
  useRouter: () => ({
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

describe('SearchPageClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders the idle state before a search is submitted', () => {
    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery=""
        isAuthenticated={false}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Find a movie' }),
    ).toBeTruthy();
    expect(screen.getByPlaceholderText('Search by title')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
    expect(screen.getByText(/Enter a movie title above/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('appends unique results and disables loading more until the page completes', async () => {
    const matrix = buildNormalizedMovieSummary(TEST_TMDB_IDS.MATRIX);
    const inception = buildNormalizedMovieSummary(TEST_TMDB_IDS.INCEPTION);
    let resolvePage: (response: Response) => void = () => {};
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ results: [matrix], page: 1, totalPages: 2 }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolvePage = resolve; }));
    render(<SearchPageClient availableWatchlists={[]} initialQuery="matrix" isAuthenticated={false} />);
    const loadMore = await screen.findByRole('button', { name: 'Load more', exact: true });
    fireEvent.click(loadMore);
    expect((screen.getByRole('button', { name: 'Loading more…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('heading', { name: 'The Matrix', exact: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Loading more…' }));
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolvePage(Response.json({ results: [matrix, inception, inception], page: 2, totalPages: 2 }));
    });

    expect(screen.getAllByRole('heading', { name: 'Inception', exact: true })).toHaveLength(1);
    expect(screen.getAllByRole('heading', { name: 'The Matrix', exact: true })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more', exact: true })).toBeNull();
    expect(fetch).toHaveBeenLastCalledWith('/api/movies/search?q=matrix&page=2', {
      method: 'GET', cache: 'no-store', signal: expect.any(AbortSignal),
    });
  });

  it('retains loaded movies on failure and retries the failed page', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({
        results: buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]).results, page: 1, totalPages: 2,
      }))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(Response.json({
        results: buildTmdbSearchResponse([TEST_TMDB_IDS.INCEPTION]).results, page: 2, totalPages: 2,
      }));
    render(<SearchPageClient availableWatchlists={[]} initialQuery="matrix" isAuthenticated={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load more', exact: true }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'The Matrix', exact: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more', exact: true }));
    await screen.findByRole('heading', { name: 'Inception', exact: true });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/movies/search?q=matrix', '/api/movies/search?q=matrix&page=2',
      '/api/movies/search?q=matrix&page=2',
    ]);
  });

  it('resets paging for a new query and ignores a stale page response', async () => {
    let resolvePage: (response: Response) => void = () => {};
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({
        results: buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]).results, page: 1, totalPages: 3,
      }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolvePage = resolve; }))
      .mockResolvedValueOnce(Response.json({
        results: buildTmdbSearchResponse([TEST_TMDB_IDS.INCEPTION]).results, page: 1, totalPages: 1,
      }));
    const { rerender } = render(
      <SearchPageClient availableWatchlists={[]} initialQuery="matrix" isAuthenticated={false} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Load more', exact: true }));
    rerender(<SearchPageClient availableWatchlists={[]} initialQuery="inception" isAuthenticated={false} />);
    await screen.findByRole('heading', { name: 'Inception', exact: true });
    await act(async () => {
      resolvePage(Response.json({
        results: buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]).results, page: 2, totalPages: 3,
      }));
    });
    expect(screen.queryByRole('heading', { name: 'The Matrix', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: /Load(ing)? more/ })).toBeNull();
    expect(vi.mocked(fetch).mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith('/api/movies/search?q=inception', {
      method: 'GET', cache: 'no-store',
    });
  });

  it('shows a loading state while the initial query is in flight', () => {
    vi.mocked(fetch).mockImplementation(
      () => new Promise(() => {}),
    );

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="matrix"
        isAuthenticated={false}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Searching…' })).toBeTruthy();
    expect(screen.getByText(/Looking up matches for/)).toBeTruthy();
    expect(screen.getByText('matrix')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(
      '/api/movies/search?q=matrix',
      {
        method: 'GET',
        cache: 'no-store',
      },
    );
  });

  it('renders search results from stable fixtures', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="matrix"
        isAuthenticated={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Search results' })).toBeTruthy();
    });

    expect(screen.getByText('1 match for')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.getByText('Mar 31, 1999')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'The Matrix' }).getAttribute('href'))
      .toBe('/movies/603?from=%2Fsearch%3Fq%3Dmatrix');
  });

  it.each([
    ['2027-03-05', 'Mar 5, 2027'],
    [null, 'Release date TBA'],
    ['', 'Release date TBA'],
    ['not-a-date', 'Release date TBA'],
  ])('renders a search release date of %s as %s', async (releaseDate, expected) => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [buildNormalizedMovieSummary(undefined, { releaseDate })],
      }),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="matrix"
        isAuthenticated={false}
      />,
    );

    expect(await screen.findByText(expected)).toBeTruthy();
    expect(screen.queryByText('Invalid Date')).toBeNull();
  });

  it('renders the empty state when no movies match the query', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ results: [] }),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="unknown-title"
        isAuthenticated={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'No matches yet' })).toBeTruthy();
    });

    expect(screen.getByText(/No movies matched/)).toBeTruthy();
    expect(screen.getByText('unknown-title')).toBeTruthy();
    expect(screen.getByText(/Check the spelling/)).toBeTruthy();
  });

  it('surfaces search endpoint failures without crashing', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      json: async () => ({
        error: 'Movie search is unavailable until TMDb is configured.',
      }),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="matrix"
        isAuthenticated={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Search unavailable')).toBeTruthy();
    });

    expect(screen.getByText('Movie search is unavailable right now.')).toBeTruthy();
    expect(screen.queryByText(/TMDb/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Search results' })).toBeNull();
  });

  it('says to wait when there are too many lookups', async () => {
    const limited = () => Response.json({ error: 'no', code: 'rate_limited' }, { status: 503 });
    vi.mocked(fetch)
      .mockResolvedValueOnce(limited())
      .mockResolvedValueOnce(Response.json({
        results: buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]).results, page: 1, totalPages: 2,
      }))
      .mockResolvedValueOnce(limited());
    render(<SearchPageClient availableWatchlists={[]} initialQuery="matrix" isAuthenticated={false} />);

    expect(await screen.findByText(/^Too many movie lookups .* Wait a minute/)).toBeTruthy();
    expect(screen.queryByText(/another title/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Too many movie lookups/);
  });

  it.each(['network', 'invalid-json'])(
    'retries the submitted query after a %s failure, without submitting an edited title',
    async (failure) => {
      const failedResponse = failure === 'network'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve({
          ok: false,
          json: async () => { throw new SyntaxError('Invalid JSON'); },
        } as Response);
      vi.mocked(fetch)
        .mockReturnValueOnce(failedResponse)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]),
        } as Response);

      const { container } = render(
        <SearchPageClient
          availableWatchlists={[]}
          initialQuery="matrix"
          isAuthenticated={false}
        />,
      );
      const liveRegion = container.querySelector('[aria-live="polite"]');

      await waitFor(() => {
        expect(liveRegion?.textContent).toContain('Search unavailable');
      });
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'another title' } });
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
      });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(fetch).toHaveBeenLastCalledWith('/api/movies/search?q=matrix', {
        method: 'GET',
        cache: 'no-store',
      });
      expect(container.querySelector('[aria-live="polite"]')).toBe(liveRegion);
      expect(liveRegion?.textContent).toContain('Search complete: 1 match for matrix.');
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    },
  );

  it('prompts anonymous visitors to sign in before adding movies', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="matrix"
        isAuthenticated={false}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: 'Sign in to add movies to your watchlist' }),
      ).toBeTruthy();
    });

    expect(screen.getByRole('link', { name: 'Sign in to add' }).getAttribute('href')).toBe(
      '/sign-in?next=%2Fsearch%3Fq%3Dmatrix',
    );
    expect(screen.queryByRole('button', { name: /^Add to/ })).toBeNull();
  });

  describe('choosing lists for a movie', () => {
    const personal = buildWatchlistSummary();
    const shared = buildWatchlistSummary({
      id: 'shared-watchlist-1', kind: 'shared', name: 'Movie Watch List',
    });
    const readOnly = buildWatchlistSummary({
      canEdit: false, id: 'shared-watchlist-readonly', kind: 'shared', name: 'Curated picks',
    });
    const added = (id: string) => Response.json({ created: true, item: { id } }, { status: 201 });

    async function renderResults(
      props: Partial<Parameters<typeof SearchPageClient>[0]> = {},
      tmdbIds: number[] = [TEST_TMDB_IDS.MATRIX],
    ) {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(buildTmdbSearchResponse(tmdbIds)));
      render(
        <SearchPageClient
          availableWatchlists={[personal, shared]}
          initialQuery="matrix"
          isAuthenticated
          {...props}
        />,
      );
      await screen.findByRole('heading', { name: 'The Matrix' });
    }

    const choice = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;

    it('moves a movie from the wrong list to the right one, showing each list by name', async () => {
      await renderResults();
      expect(screen.queryByRole('checkbox')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Add to a list' }));
      expect(choice('My watchlist').checked).toBe(false);

      vi.mocked(fetch).mockResolvedValueOnce(added('item-a'));
      fireEvent.click(choice('My watchlist'));
      expect(await screen.findByText('On My watchlist')).toBeTruthy();
      expect(choice('Movie Watch List').checked).toBe(false);

      vi.mocked(fetch).mockResolvedValueOnce(added('item-b'));
      fireEvent.click(choice('Movie Watch List'));
      expect(await screen.findByText('On Movie Watch List')).toBeTruthy();
      expect(screen.getByText('On My watchlist')).toBeTruthy();
      expect(fetch).toHaveBeenLastCalledWith('/api/watchlist', expect.objectContaining({
        body: JSON.stringify({ tmdb_id: TEST_TMDB_IDS.MATRIX, watchlist_id: shared.id }),
        method: 'POST',
      }));

      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ deleted: true }));
      fireEvent.click(choice('My watchlist'));
      await waitFor(() => expect(screen.queryByText('On My watchlist')).toBeNull());
      expect(screen.getByText('On Movie Watch List')).toBeTruthy();
      expect(screen.getByText('Removed from My watchlist.').getAttribute('role')).toBe('status');
      expect(fetch).toHaveBeenLastCalledWith(
        '/api/watchlist/item-a?watchlist_id=personal-watchlist-1', { method: 'DELETE' },
      );

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.getByRole('button', { name: 'Change lists' })).toBeTruthy();
    });

    it('shows lists the movie was already on, and offers only lists the person can change', async () => {
      await renderResults({
        availableWatchlists: [personal, shared, readOnly],
        savedMovies: {
          [TEST_TMDB_IDS.MATRIX]: { [shared.id]: 'item-b', [readOnly.id]: 'item-c' },
        },
      });

      expect(screen.getByText('On Movie Watch List')).toBeTruthy();
      expect(screen.getByText('On Curated picks')).toBeTruthy();
      expect(screen.getByText('You can view but not add to: Curated picks.')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Change lists' }));
      expect(choice('Movie Watch List').checked).toBe(true);
      expect(choice('My watchlist').checked).toBe(false);
      expect(screen.queryByRole('checkbox', { name: 'Curated picks' })).toBeNull();
    });

    it('opens the choices for one movie at a time', async () => {
      await renderResults({}, [TEST_TMDB_IDS.MATRIX, TEST_TMDB_IDS.INCEPTION]);
      const [first, second] = screen.getAllByRole('button', { name: 'Add to a list' });
      fireEvent.click(first);
      expect(screen.getByRole('group', { name: 'Lists for The Matrix' })).toBeTruthy();
      fireEvent.click(second);
      expect(screen.queryByRole('group', { name: 'Lists for The Matrix' })).toBeNull();
      expect(screen.getByRole('group', { name: 'Lists for Inception' })).toBeTruthy();
    });

    it('ignores a second press while the first is still saving', async () => {
      await renderResults();
      fireEvent.click(screen.getByRole('button', { name: 'Add to a list' }));
      let finish: (response: Response) => void = () => {};
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      fireEvent.click(choice('My watchlist'));
      expect(choice('My watchlist').checked).toBe(true);
      expect(screen.queryByText('On My watchlist')).toBeNull();
      fireEvent.click(choice('My watchlist'));
      expect(fetch).toHaveBeenCalledTimes(2);
      await act(async () => { finish(added('item-a')); });
      expect(choice('My watchlist').checked).toBe(true);
      expect(screen.getByText('On My watchlist')).toBeTruthy();
    });

    it('puts the tick back and says which list failed', async () => {
      await renderResults({ savedMovies: { [TEST_TMDB_IDS.MATRIX]: { [shared.id]: 'item-b' } } });
      fireEvent.click(screen.getByRole('button', { name: 'Change lists' }));

      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'no' }, { status: 403 }));
      fireEvent.click(choice('My watchlist'));
      expect((await screen.findByRole('alert')).textContent)
        .toBe('Could not add this movie to My watchlist. Try again.');
      expect(choice('My watchlist').checked).toBe(false);

      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({ error: 'no', code: 'rate_limited' }, { status: 503 }),
      );
      fireEvent.click(choice('My watchlist'));
      expect(await screen.findByText(/^Could not add this movie to My watchlist\. Too many movie lookups/))
        .toBeTruthy();

      vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
      fireEvent.click(choice('Movie Watch List'));
      expect(await screen.findByText('Could not remove this movie from Movie Watch List. Try again.')).toBeTruthy();
      expect(choice('Movie Watch List').checked).toBe(true);
    });

    it('treats a movie someone else already removed as off the list', async () => {
      await renderResults({ savedMovies: { [TEST_TMDB_IDS.MATRIX]: { [shared.id]: 'item-b' } } });
      fireEvent.click(screen.getByRole('button', { name: 'Change lists' }));
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'gone' }, { status: 404 }));
      fireEvent.click(choice('Movie Watch List'));
      await waitFor(() => expect(screen.queryByText('On Movie Watch List')).toBeNull());
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('adds to the list the search was opened from in one press, and still offers the others', async () => {
      await renderResults({ availableWatchlists: [personal, shared, readOnly], listId: shared.id });
      expect(screen.getByRole('link', { name: /Movie Watch List$/ }).getAttribute('href'))
        .toBe(`/watchlist/${shared.id}`);
      expect(screen.getByText('Find a movie and add it to Movie Watch List.')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'The Matrix' }).getAttribute('href'))
        .toBe(`/movies/603?from=${encodeURIComponent(`/search?list=${shared.id}&q=matrix`)}`);

      vi.mocked(fetch).mockResolvedValueOnce(added('item-b'));
      fireEvent.click(screen.getByRole('button', { name: 'Add to Movie Watch List' }));
      expect(await screen.findByText('On Movie Watch List')).toBeTruthy();
      expect(fetch).toHaveBeenLastCalledWith('/api/watchlist', expect.objectContaining({
        body: JSON.stringify({ tmdb_id: TEST_TMDB_IDS.MATRIX, watchlist_id: shared.id }),
      }));
      expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Other lists' }));
      expect(screen.getAllByRole('checkbox')).toEqual([choice('My watchlist')]);
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByRole('checkbox')).toBeNull();
    });

    it.each([['unknown', 'someone-elses-list'], ['view-only', readOnly.id]])(
      'ignores an %s list in the address',
      async (_label, listId) => {
        await renderResults({ availableWatchlists: [personal, shared, readOnly], listId });
        expect(screen.getByRole('button', { name: 'Add to a list' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Other lists' })).toBeNull();
        expect(screen.getByText('Find a movie and add it to one of your watchlists.')).toBeTruthy();
        expect(screen.queryByRole('link', { name: /Curated picks/ })).toBeNull();
      },
    );

    it('has no other lists to offer when the search was opened from the only list', async () => {
      await renderResults({ availableWatchlists: [personal], listId: personal.id });
      expect(screen.getByRole('button', { name: 'Add to My watchlist' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Other lists' })).toBeNull();
    });

    it('adds and removes with one button when there is only one list', async () => {
      await renderResults({ availableWatchlists: [personal] });
      vi.mocked(fetch).mockResolvedValueOnce(added('item-a'));
      fireEvent.click(screen.getByRole('button', { name: 'Add to My watchlist' }));
      expect(await screen.findByText('On My watchlist')).toBeTruthy();

      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ deleted: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
      expect(await screen.findByRole('button', { name: 'Add to My watchlist' })).toBeTruthy();
      expect(screen.queryByText('On My watchlist')).toBeNull();
    });
  });

  it('surfaces a read-only message when no accessible watchlists allow edits', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[
          buildWatchlistSummary({
            canEdit: false,
            id: 'shared-watchlist-readonly',
            kind: 'shared',
            name: 'Curated picks',
          }),
        ]}
        initialQuery="matrix"
        isAuthenticated
      />,
    );

    await waitFor(() => {
      expect(
        screen.getAllByText(
          'You can only view the watchlists shared with you, so you cannot add movies to them.',
        ),
      ).toHaveLength(1);
      expect(screen.queryByRole('button', { name: /^Add to/ })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Sign in to add' })).toBeNull();
    });
  });

  it('shows a watchlist load error notice (not the read-only message) when watchlistLoadFailed is true', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => buildTmdbSearchResponse([TEST_TMDB_IDS.MATRIX]),
    } as Response);

    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery="matrix"
        isAuthenticated
        watchlistLoadFailed
      />,
    );

    await waitFor(() => {
      expect(
        screen.getAllByText(
          'We could not load your watchlists, so you cannot add movies right now. You can still search.',
        ),
      ).toHaveLength(1);
      expect(screen.queryByRole('button', { name: /^Add to/ })).toBeNull();
      expect(
        screen.queryByText(
          'You can only view the watchlists shared with you, so you cannot add movies to them.',
        ),
      ).toBeNull();
    });
  });

  it('updates the search input as the visitor types', () => {
    render(
      <SearchPageClient
        availableWatchlists={[]}
        initialQuery=""
        isAuthenticated={false}
      />,
    );

    const searchInput = screen.getByPlaceholderText('Search by title') as HTMLInputElement;

    fireEvent.change(searchInput, {
      target: { value: '  inception  ' },
    });

    expect(searchInput.value).toBe('  inception  ');
  });
});
