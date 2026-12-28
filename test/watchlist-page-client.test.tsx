// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import {
  WatchlistPageClient as PageClient,
  type WatchlistPageClientProps,
} from '../src/app/watchlist/watchlist-page-client';
import { buildWatchlistSummary } from './support';

const personal = buildWatchlistSummary();
const shared = buildWatchlistSummary({
  id: 'shared-watchlist-1',
  kind: 'shared',
  name: 'Friday movie night',
});

// Someone who signed up a while ago. What a new person sees is in first-steps.test.tsx.
const WatchlistPageClient = (props: Omit<WatchlistPageClientProps, 'accountId' | 'isNewAccount'>) => (
  <PageClient accountId="user-1" isNewAccount={false} {...props} />
);

const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

describe('WatchlistPageClient', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('links every list to its own page and says what is on it', () => {
    render(
      <WatchlistPageClient
        initialSummaries={{
          [personal.id]: {
            movieCount: 4,
            toWatchCount: 3,
            upcomingReleases: [
              { releaseDate: '2020-01-01', title: 'Already Out' },
              { releaseDate: '2099-03-05', title: 'Next Year' },
            ],
          },
          [shared.id]: { movieCount: 2, toWatchCount: 0, upcomingReleases: [] },
        }}
        initialWatchlists={[personal, shared]}
        loadFailed={false}
      />,
    );

    const [personalRow, sharedRow] = screen.getAllByRole('listitem');

    expect(screen.getByRole('link', { name: 'My watchlist' }).getAttribute('href'))
      .toBe(`/watchlist/${personal.id}`);
    expect(personalRow.textContent).toContain('Private');
    expect(personalRow.textContent).toContain('3 to watch');
    expect(personalRow.textContent).toContain('Next out: Next Year, Mar 5, 2099');
    expect(screen.getByRole('link', { name: 'Friday movie night' }).getAttribute('href'))
      .toBe(`/watchlist/${shared.id}`);
    expect(sharedRow.textContent).toContain('Shared');
    expect(sharedRow.textContent).toContain('Everything watched');
    expect(sharedRow.textContent).not.toContain('Next out');
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent))
      .toEqual(['Your lists']);
  });

  it('picks the next movie by the date where the viewer is, not by UTC', () => {
    vi.stubEnv('TZ', 'America/Chicago');
    // 8 pm on March 5 in Chicago, already March 6 in UTC.
    vi.useFakeTimers({ now: new Date('2027-03-06T02:00:00Z') });

    try {
      render(
        <WatchlistPageClient
          initialSummaries={{
            [personal.id]: {
              movieCount: 2,
              toWatchCount: 2,
              upcomingReleases: [
                { releaseDate: '2027-03-05', title: 'Out Today' },
                { releaseDate: '2027-03-06', title: 'Out Tomorrow' },
              ],
            },
          }}
          initialWatchlists={[personal]}
          loadFailed={false}
        />,
      );

      expect(screen.getByRole('listitem').textContent).toContain('Next out: Out Today, Mar 5, 2027');
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('still opens the lists when their counts are missing', () => {
    render(
      <WatchlistPageClient
        initialSummaries={{}}
        initialWatchlists={[personal]}
        loadFailed={false}
      />,
    );

    expect(screen.getByRole('link', { name: 'My watchlist' })).toBeTruthy();
    expect(screen.queryByText(/to watch|No movies yet|Everything watched/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when the lists cannot be loaded', () => {
    render(<WatchlistPageClient initialSummaries={{}} initialWatchlists={[]} loadFailed />);

    expect(screen.getByRole('alert').textContent).toContain('We couldn’t load your lists');
    expect(screen.queryByText('You don’t have any lists yet. Create one below.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create list' })).toBeTruthy();
  });

  it('shows a plain message on the name field when the name is rejected', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'A shared watchlist name is required.' }),
    } as Response);

    render(
      <WatchlistPageClient
        initialSummaries={{}}
        initialWatchlists={[buildWatchlistSummary()]}
        loadFailed={false}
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
        initialSummaries={{}}
        initialWatchlists={[buildWatchlistSummary()]}
        loadFailed={false}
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
        initialSummaries={{}}
        initialWatchlists={[]}
        loadFailed={false}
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
    expect(screen.getByText('No movies yet')).toBeTruthy();
  });
});
