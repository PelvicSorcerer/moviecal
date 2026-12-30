// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import {
  buildWatchlistItem,
  buildWatchlistMovie,
  buildWatchlistSummary,
} from './support';
import { chooseFromMenu, sortedBy } from './support/menus';

const leftTheaters = buildWatchlistItem({
  movie: buildWatchlistMovie(undefined, { theaterStatus: 'left' }),
});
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
    // The test movie is old, and the default sort puts old movies under a heading.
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

      expect(sortedBy()).toBe('Title: A–Z · Upcoming');
      expect(screen.getByText('No movies match this filter')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
      expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
      expect(window.location.search).toBe('?sort=title&other=keep');
      expect(window.location.hash).toBe('#movies');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('opens on soonest first, with movies that have left theaters under a heading at the end', () => {
      window.history.replaceState(null, '', '/watchlist/list-1');
      render(
        <WatchlistDetailClient
          initialItems={[
            leftTheaters,
            buildWatchlistItem({
              id: 'playing',
              movie: buildWatchlistMovie(undefined, {
                title: 'Ebenezer', releaseDate: '2020-11-11', theaterStatus: 'playing',
              }),
            }),
            buildWatchlistItem({
              id: 'upcoming',
              movie: buildWatchlistMovie(undefined, { title: 'Next Year', releaseDate: '2999-01-01' }),
            }),
          ]}
          showtimesEnabled
          watchlist={watchlist}
        />,
      );

      const headings = () => screen.getAllByRole('heading')
        .map(({ tagName, textContent }) => `${tagName} ${textContent}`)
        .slice(-4);

      expect(sortedBy()).toBe('Release date: soonest first');
      expect(headings()).toEqual(['H3 Ebenezer', 'H3 Next Year', 'H3 Left theaters', 'H4 The Matrix']);
      const older = screen.getByRole('list', { name: 'Left theaters' });
      expect(within(older).getAllByRole('listitem')).toHaveLength(1);

      // Only the one that is playing offers them.
      const [showtimes, ...others] = screen.getAllByRole('button', { name: 'Showtimes' });
      expect(others).toEqual([]);
      expect(showtimes.closest('li')?.textContent).toContain('Ebenezer');

      chooseFromMenu('Release date: latest first');
      expect(headings().slice(-3)).toEqual(['H3 Next Year', 'H3 Ebenezer', 'H3 The Matrix']);
      expect(screen.queryByText('Left theaters')).toBeNull();
    });

    it('leaves showtimes out only for a movie known not to play near home, and puts it under its own heading', () => {
      window.history.replaceState(null, '', '/watchlist/list-1');
      const playing = (title: string, status: 'yes' | 'no' | 'unknown') => buildWatchlistItem({
        id: title,
        movie: buildWatchlistMovie(undefined, {
          nearHome: { checkedOn: status === 'unknown' ? null : '2026-12-28', status },
          releaseDate: '2020-11-11',
          theaterStatus: 'playing',
          title,
        }),
      });
      render(
        <WatchlistDetailClient
          initialItems={[playing('Nearby', 'yes'), playing('Elsewhere', 'no'), playing('Not known', 'unknown')]}
          showtimesEnabled
          watchlist={watchlist}
        />,
      );

      const offered = screen.getAllByRole('button', { name: 'Showtimes' })
        .map((showtimes) => within(showtimes.closest('li')!).getByRole('heading').textContent);
      expect(offered.sort()).toEqual(['Nearby', 'Not known']);
      expect(within(screen.getByRole('list', { name: 'No showtimes found nearby' })).getAllByRole('heading')
        .map((heading) => heading.textContent)).toEqual(['Elsewhere']);
      expect(screen.queryByText('Left theaters')).toBeNull();
    });

    it('shows a list on which every movie has left theaters', () => {
      window.history.replaceState(null, '', '/watchlist/list-1');
      render(
        <WatchlistDetailClient
          initialItems={[leftTheaters]}
          watchlist={watchlist}
        />,
      );

      expect(screen.getAllByRole('list')).toHaveLength(1);
      expect(screen.getByRole('list', { name: 'Left theaters' })).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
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
      expect(screen.queryByRole('button', { name: /^Sort and filter/ })).toBeNull();
    });

    it('updates controls when browser history changes', () => {
      render(
        <WatchlistDetailClient
          initialItems={[leftTheaters]}
          watchlist={watchlist}
        />,
      );
      window.history.replaceState(null, '', '/watchlist/list-1?sort=title&filter=upcoming');
      fireEvent(window, new PopStateEvent('popstate'));
      expect(screen.getByText('No movies match this filter')).toBeTruthy();
      window.history.replaceState(null, '', '/watchlist/list-1?sort=invalid&filter=invalid');
      fireEvent(window, new PopStateEvent('popstate'));
      expect(sortedBy()).toBe('Release date: soonest first');
      expect(screen.getByRole('heading', { name: 'Left theaters' })).toBeTruthy();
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
      expect(screen.queryByRole('button', { name: /^Sort and filter/ })).toBeNull();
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

    chooseFromMenu('Rename', 'More');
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

    chooseFromMenu('Rename', 'More');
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

  it.each([
    ['the owner of a shared list', { kind: 'shared' }, '#invite', ['Rename', 'Invite people', 'Import a list']],
    ['an editor', { kind: 'shared' }, undefined, ['Rename', 'Import a list']],
    ['one’s own list', { kind: 'personal' }, undefined, ['Import a list']],
    ['someone who can only view it', { canEdit: false, kind: 'shared' }, undefined, null],
  ] as const)('offers under More what %s can do', (_who, summary, inviteHref, offered) => {
    render(
      <WatchlistDetailClient
        initialItems={[buildWatchlistItem()]}
        inviteHref={inviteHref}
        watchlist={buildWatchlistSummary(summary)}
      />,
    );
    const more = screen.queryByRole('button', { name: 'More' });
    if (more) fireEvent.click(more);
    expect(more && screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(offered);
  });
});
