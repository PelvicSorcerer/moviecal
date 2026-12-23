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
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['personal', 'shared'] as const)('links an empty %s watchlist to Search', (kind) => {
    render(
      <WatchlistDetailClient
        initialItems={[]}
        watchlist={buildWatchlistSummary({ kind, name: 'Movie night' })}
      />,
    );

    expect(screen.getByRole('heading', { name: 'This watchlist is empty' })).toBeTruthy();
    expect(screen.getByText('Search for a movie and add it to Movie night.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Search movies' }).getAttribute('href')).toBe('/search');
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
