// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WatchlistPageClient } from '../src/app/watchlist/watchlist-page-client';
import {
  buildWatchlistItem,
  buildWatchlistMovie,
  buildWatchlistSummary,
} from './support';

describe('WatchlistPageClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    window.history.replaceState(null, '', '/watchlist');
  });

  it('loads URL state, clears an empty filter, and preserves the sort and unrelated URL state', () => {
    window.history.replaceState(null, '', '/watchlist?sort=title&filter=upcoming&other=keep#movies');
    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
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

  it('leaves movies that have left theaters out of soonest first and brings them back', () => {
    window.history.replaceState(null, '', '/watchlist?sort=release-soonest');
    render(
      <WatchlistPageClient
        initialItems={[
          buildWatchlistItem(),
          buildWatchlistItem({
            id: 'upcoming',
            movie: buildWatchlistMovie(undefined, { title: 'Next Year', releaseDate: '2999-01-01' }),
          }),
        ]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    expect(screen.getByRole('heading', { name: 'Next Year' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'The Matrix' })).toBeNull();
    expect(screen.getByText(/^1 movie is left out/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show latest first' }));
    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.queryByText(/left out/)).toBeNull();
    expect(window.location.search).toBe('?sort=release-latest');
  });

  it('explains soonest first when every movie has left theaters', () => {
    window.history.replaceState(null, '', '/watchlist?sort=release-soonest&filter=released');
    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    expect(screen.getByText('These movies have probably left theaters')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show latest first' }));
    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(window.location.search).toBe('?sort=release-latest&filter=released');
  });

  it('keeps URL state after removing the last matching movie', async () => {
    window.history.replaceState(null, '', '/watchlist?sort=title&filter=released');
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ deleted: true }) } as Response);
    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.getByText('Your watchlist is empty')).toBeTruthy());
    expect(window.location.search).toBe('?sort=title&filter=released');
    expect(screen.queryByLabelText('Filter movies')).toBeNull();
  });

  it('updates controls when browser history changes', () => {
    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );
    window.history.replaceState(null, '', '/watchlist?sort=title&filter=upcoming');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByText('No movies match this filter')).toBeTruthy();
    window.history.replaceState(null, '', '/watchlist?sort=invalid&filter=invalid');
    fireEvent(window, new PopStateEvent('popstate'));
    expect((screen.getByLabelText('Sort movies') as HTMLSelectElement).value).toBe('added-newest');
    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders an empty state when there are no watchlist items', () => {
    render(
      <WatchlistPageClient
        initialItems={[]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    expect(screen.getByText('Your watchlist is empty')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Your lists' })).toBeTruthy();
    expect(screen.queryByLabelText('Sort movies')).toBeNull();
    expect(screen.getByRole('link', { name: 'Search movies' }).getAttribute('href')).toBe('/search');
    expect(screen.queryByText('No watchlists yet')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps populated watchlists without empty-state actions', () => {
    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(screen.queryByText('Your watchlist is empty')).toBeNull();
    expect(screen.queryByText('No watchlists yet')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Search movies' })).toBeNull();
  });

  it('removes an item from the UI after a successful delete request', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        deleted: true,
        id: 'watchlist-item-1',
      }),
    } as Response);

    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(screen.queryByText('The Matrix')).toBeNull();
    });

    expect(fetch).toHaveBeenCalledWith(
      '/api/watchlist/watchlist-item-1?watchlist_id=personal-watchlist-1',
      {
        method: 'DELETE',
      },
    );
    expect(
      screen.getByText('Removed The Matrix from My watchlist.'),
    ).toBeTruthy();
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
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('We couldn’t remove The Matrix. Try again.');
    });

    expect(screen.getByRole('heading', { name: 'The Matrix' })).toBeTruthy();
    expect(screen.queryByText(/Supabase/)).toBeNull();
  });

  it('says so when the movie was already removed somewhere else', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Watchlist item not found.' }),
    } as Response);

    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe(
        'The Matrix is no longer on this list. Refresh the page to see the latest.',
      );
    });
  });

  it('shows a plain message on the name field when the name is rejected', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'A shared watchlist name is required.' }),
    } as Response);

    render(
      <WatchlistPageClient
        initialItems={[]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create list' }));

    await waitFor(() => {
      expect(screen.getByText('Enter a name of up to 80 characters.')).toBeTruthy();
    });
    expect(screen.getByLabelText('New shared list').getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText('A shared watchlist name is required.')).toBeNull();
  });

  it('shows a plain message when a list cannot be created', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Supabase request failed.' }),
    } as Response);

    render(
      <WatchlistPageClient
        initialItems={[]}
        initialWatchlists={[buildWatchlistSummary()]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    fireEvent.change(screen.getByLabelText('New shared list'), { target: { value: 'Friday movie night' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('We couldn’t create the list. Try again.');
    });
    expect((screen.getByLabelText('New shared list') as HTMLInputElement).value).toBe('Friday movie night');
  });

  it('creates a first list with the form and replaces the empty message', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        watchlist: buildWatchlistSummary({
          id: 'shared-watchlist-1',
          kind: 'shared',
          name: 'Friday movie night',
        }),
      }),
    } as Response);

    render(
      <WatchlistPageClient
        initialItems={[]}
        initialWatchlists={[]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId={null}
      />,
    );

    expect(screen.getByText('You don’t have any lists yet. Create one below.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('New shared list'), {
      target: { value: 'Friday movie night' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }));

    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: 'Friday movie night' }).getAttribute('href'),
      ).toBe('/watchlist/shared-watchlist-1');
    });

    expect(fetch).toHaveBeenCalledWith('/api/watchlist/shared', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Friday movie night' }),
    });
    expect(
      screen.getByText('Created Friday movie night.'),
    ).toBeTruthy();
    expect(screen.queryByText('You don’t have any lists yet. Create one below.')).toBeNull();
  });

  it('links accessible watchlists to their detail pages', () => {
    render(
      <WatchlistPageClient
        initialItems={[]}
        initialWatchlists={[
          buildWatchlistSummary(),
          buildWatchlistSummary({
            id: 'shared-watchlist-1',
            kind: 'shared',
            name: 'Friday movie night',
          }),
        ]}
        overviewErrorMessage={null}
        personalItemsErrorMessage={null}
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    expect(screen.getByRole('link', { name: 'My watchlist' }).getAttribute('href')).toBe(
      '/watchlist/personal-watchlist-1',
    );
    expect(
      screen.getByRole('link', { name: 'Friday movie night' }).getAttribute('href'),
    ).toBe('/watchlist/shared-watchlist-1');
    expect(screen.getByText('Private')).toBeTruthy();
    expect(screen.getByText('Shared')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'Your lists',
      'My watchlist',
    ]);
  });

  it('shows the overview error without hiding the personal watchlist section', () => {
    render(
      <WatchlistPageClient
        initialItems={[buildWatchlistItem()]}
        initialWatchlists={[]}
        overviewErrorMessage="Refresh the page to try again."
        personalItemsErrorMessage={null}
        personalWatchlistId={null}
      />,
    );

    expect(screen.getByText('We couldn’t load your lists')).toBeTruthy();
    expect(screen.queryByText('You don’t have any lists yet. Create one below.')).toBeNull();
    expect(screen.getByText('Refresh the page to try again.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'My watchlist' })).toBeTruthy();
    expect(screen.getByText('The Matrix')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create list' })).toBeTruthy();
  });

  it('shows the personal items error without hiding the watchlist overview', () => {
    render(
      <WatchlistPageClient
        initialItems={[]}
        initialWatchlists={[
          buildWatchlistSummary(),
          buildWatchlistSummary({
            id: 'shared-watchlist-1',
            kind: 'shared',
            name: 'Friday movie night',
          }),
        ]}
        overviewErrorMessage={null}
        personalItemsErrorMessage="Refresh the page to try again."
        personalWatchlistId="personal-watchlist-1"
      />,
    );

    expect(screen.getByText('We couldn’t load your movies')).toBeTruthy();
    expect(screen.getByText('Refresh the page to try again.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Friday movie night' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Your lists' })).toBeTruthy();
    expect(screen.queryByText('Your watchlist is empty')).toBeNull();
  });
});
