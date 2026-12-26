// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import {
  buildWatchlistItem,
  buildWatchlistMovie,
  buildWatchlistSummary,
} from './support';

const refresh = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh,
  }),
}));

describe('WatchlistDetailClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    refresh.mockReset();
    // The test movie is old, and the default sort leaves old movies out.
    window.history.replaceState(null, '', '/watchlist/list-1?sort=title');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['personal', 'shared'] as const)('links an empty %s watchlist to Search', (kind) => {
    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({ id: 'list 1', kind, name: 'Movie night' })}
      />,
    );

    expect(screen.getByRole('heading', { name: 'This watchlist is empty' })).toBeTruthy();
    expect(screen.getByText('Search for a movie and add it to Movie night.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Search movies' }).getAttribute('href')).toBe('/search?list=list%201');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('guides read-only members toward a watchlist they can edit', () => {
    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({ kind: 'shared', canEdit: false })}
      />,
    );

    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.getByText('Nothing has been added to this list yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Search movies' }).getAttribute('href')).toBe('/search');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('renders populated lists without the empty-state action', () => {
    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        watchlist={buildWatchlistSummary()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(screen.queryByText('This watchlist is empty')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Search movies' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Add movies' }).getAttribute('href'))
      .toBe('/search?list=personal-watchlist-1');
  });

  it('does not offer to add movies to a list the person can only view', () => {
    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        watchlist={buildWatchlistSummary({ kind: 'shared', canEdit: false })}
      />,
    );

    expect(screen.queryByRole('link', { name: 'Add movies' })).toBeNull();
  });

  describe.each(['personal', 'shared'] as const)('%s watchlist release dates', (kind) => {
    it.each([
      ['2027-03-05', 'Mar 5, 2027'],
      ['2027-01-01', 'Jan 1, 2027'],
      [null, 'Release date TBA'],
      ['', 'Release date TBA'],
      ['2027-02-29', 'Release date TBA'],
    ])('renders %s as %s', (releaseDate, expected) => {
      render(
        <WatchlistDetailClient
          initialItems={[buildWatchlistItem({
            movie: buildWatchlistMovie(undefined, { releaseDate }),
          })]}
          watchlist={buildWatchlistSummary({ kind })}
        />,
      );

      expect(screen.getByText(expected)).toBeTruthy();
      expect(screen.queryByText('Invalid Date')).toBeNull();
      expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['personal', buildWatchlistSummary()],
    ['shared', buildWatchlistSummary({ kind: 'shared', name: 'Friday movie night' })],
    ['view-only', buildWatchlistSummary({ canEdit: false, kind: 'shared' })],
  ])('sorting and filtering a %s list', (access, watchlist) => {
    it('loads URL state, clears an empty filter, and preserves the sort and unrelated URL state', () => {
      window.history.replaceState(null, '', '/watchlist/list-1?sort=title&filter=upcoming&other=keep#movies');
      render(
        <WatchlistDetailClient
          initialItems={[buildWatchlistItem()]}
          watchlist={watchlist}
        />,
      );

      expect((screen.getByLabelText('Sort movies') as HTMLSelectElement).value).toBe('title');
      expect(screen.getByText('No movies match this filter')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
      expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
      expect(window.location.search).toBe('?sort=title&other=keep');
      expect(window.location.hash).toBe('#movies');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('opens on soonest first, without movies that have left theaters, and brings them back', () => {
      window.history.replaceState(null, '', '/watchlist/list-1');
      render(
        <WatchlistDetailClient
          initialItems={[
            buildWatchlistItem(),
            buildWatchlistItem({
              id: 'upcoming',
              movie: buildWatchlistMovie(undefined, { title: 'Next Year', releaseDate: '2999-01-01' }),
            }),
          ]}
          watchlist={watchlist}
        />,
      );

      expect((screen.getByLabelText('Sort movies') as HTMLSelectElement).value).toBe('release-soonest');
      expect(screen.getByRole('heading', { name: 'Next Year' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'The Matrix' })).toBeNull();
      expect(screen.getByText(/^1 movie is left out/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Show latest first' }));
      expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
      expect(screen.queryByText(/left out/)).toBeNull();
      expect(window.location.search).toBe('?sort=release-latest');
    });

    it('explains soonest first when every movie has left theaters', () => {
      window.history.replaceState(null, '', '/watchlist/list-1?filter=released');
      render(
        <WatchlistDetailClient
          initialItems={[buildWatchlistItem()]}
          watchlist={watchlist}
        />,
      );

      expect(screen.getByText('These movies have probably left theaters')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Show latest first' }));
      expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
      expect(window.location.search).toBe('?filter=released&sort=release-latest');
    });

    it.skipIf(access === 'view-only')('keeps URL state after removing the last matching movie', async () => {
      window.history.replaceState(null, '', '/watchlist/list-1?sort=title&filter=released');
      vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ deleted: true }) } as Response);
      render(
        <WatchlistDetailClient
          initialItems={[buildWatchlistItem()]}
          watchlist={watchlist}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
      await waitFor(() => expect(screen.getByText('This watchlist is empty')).toBeTruthy());
      expect(window.location.search).toBe('?sort=title&filter=released');
      expect(screen.queryByLabelText('Filter movies')).toBeNull();
    });

    it('updates controls when browser history changes', () => {
      render(
        <WatchlistDetailClient
          initialItems={[buildWatchlistItem()]}
          watchlist={watchlist}
        />,
      );
      window.history.replaceState(null, '', '/watchlist/list-1?sort=title&filter=upcoming');
      fireEvent(window, new PopStateEvent('popstate'));
      expect(screen.getByText('No movies match this filter')).toBeTruthy();
      window.history.replaceState(null, '', '/watchlist/list-1?sort=invalid&filter=invalid');
      fireEvent(window, new PopStateEvent('popstate'));
      expect((screen.getByLabelText('Sort movies') as HTMLSelectElement).value).toBe('release-soonest');
      expect(screen.getByText('These movies have probably left theaters')).toBeTruthy();
    });

    it('has no sort or filter for watched movies', () => {
      window.history.replaceState(null, '', '/watchlist/list-1?show=watched&filter=upcoming');
      render(
        <WatchlistDetailClient
          initialItems={[buildWatchlistItem()]}
          initialWatched={{ [buildWatchlistItem().movie.id]: '2026-12-20T12:00:00+00:00' }}
          watchlist={watchlist}
        />,
      );
      expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
      expect(screen.queryByLabelText('Sort movies')).toBeNull();
      expect(screen.queryByLabelText('Filter movies')).toBeNull();
    });
  });

  it('removes an item from the targeted watchlist detail page', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        deleted: true,
        id: 'watchlist-item-1',
      }),
    } as Response);

    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        watchlist={buildWatchlistSummary({
          id: 'shared-watchlist-1',
          kind: 'shared',
          name: 'Friday movie night',
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(screen.queryByText('The Matrix')).toBeNull();
    });

    expect(fetch).toHaveBeenCalledWith(
      '/api/watchlist/watchlist-item-1?watchlist_id=shared-watchlist-1',
      {
        method: 'DELETE',
      },
    );
    expect(
      screen.getByText('Removed The Matrix from Friday movie night.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Search movies' })).toBeTruthy();
    // Drops the pages Next.js keeps for Back and Forward.
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('keeps the movie visible when the targeted delete fails', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({
        error: 'Watchlist item not found.',
      }),
    } as Response);

    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        watchlist={buildWatchlistSummary({
          id: 'shared-watchlist-1',
          kind: 'shared',
          name: 'Friday movie night',
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(
        screen.getByText('The Matrix is no longer on this list. Refresh the page to see the latest.'),
      ).toBeTruthy();
    });

    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.queryByText('Watchlist item not found.')).toBeNull();
  });

  it('keeps the item visible and shows an error when delete fails', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({
        error: 'Supabase request failed.',
      }),
    } as Response);

    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        watchlist={buildWatchlistSummary()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('We couldn’t remove The Matrix. Try again.');
    });

    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.queryByText(/Supabase/)).toBeNull();
  });

  it('shows a read-only state and hides remove actions for non-editable memberships', () => {
    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        watchlist={buildWatchlistSummary({
          canEdit: false,
          name: 'Curated picks',
        })}
      />,
    );

    expect(screen.getByText('View only')).toBeTruthy();
    expect(
      screen.getByText('You can see the movies on Curated picks, but you can’t add or remove them.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('lets an editor rename a shared watchlist and refreshes the page', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        watchlist: {
          canEdit: true,
          id: 'shared-watchlist-1',
          kind: 'shared',
          name: 'Saturday movie night',
          ownerUserId: 'user-1',
        },
      }),
    } as Response);

    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({
          id: 'shared-watchlist-1',
          kind: 'shared',
          name: 'Friday movie night',
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('List name'), {
      target: { value: 'Saturday movie night' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: 'Saturday movie night' }),
      ).toBeTruthy();
    });

    expect(fetch).toHaveBeenCalledWith('/api/watchlist/shared/shared-watchlist-1', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Saturday movie night' }),
    });
    expect(
      screen.getByText('Renamed watchlist to Saturday movie night.'),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows an error and keeps the previous name when rename fails', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      json: async () => ({
        error: 'Watchlist access denied.',
      }),
    } as Response);

    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({
          id: 'shared-watchlist-1',
          kind: 'shared',
          name: 'Friday movie night',
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('List name'), {
      target: { value: 'Hijacked name' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    await waitFor(() => {
      expect(screen.getByText('We couldn’t rename the list. Try again.')).toBeTruthy();
    });

    expect(screen.queryByText('Watchlist access denied.')).toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Friday movie night' }),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('hides the rename control for a personal watchlist', () => {
    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({
          canEdit: true,
          kind: 'personal',
          name: 'My watchlist',
        })}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
  });

  it('hides the rename control for a read-only shared membership', () => {
    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({
          canEdit: false,
          kind: 'shared',
          name: 'Curated picks',
        })}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
  });
});
