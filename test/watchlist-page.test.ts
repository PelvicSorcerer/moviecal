import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { SupabaseEnvironmentError } from '../src/lib/supabase/env';
import { WatchlistAccessError } from '../src/lib/watchlist';

const mocks = vi.hoisted(() => ({
  requireAuthenticatedPageSession: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
  listUserWatchlists: vi.fn(),
  listPersonalWatchlistItems: vi.fn(),
  listWatchedMovies: vi.fn(),
}));

vi.mock('../src/lib/auth/session', () => ({
  requireAuthenticatedPageSession: mocks.requireAuthenticatedPageSession,
}));

vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
  createServerSupabaseServiceRoleClient: mocks.createServerSupabaseServiceRoleClient,
}));

vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

vi.mock('../src/lib/watchlist', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/watchlist')>(
    '../src/lib/watchlist',
  );

  return {
    ...actual,
    listUserWatchlists: mocks.listUserWatchlists,
    listPersonalWatchlistItems: mocks.listPersonalWatchlistItems,
    listWatchedMovies: mocks.listWatchedMovies,
  };
});

describe('watchlist page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listWatchedMovies.mockResolvedValue({});
    mocks.requireAuthenticatedPageSession.mockResolvedValue({
      accessToken: 'access-token',
      user: {
        id: 'user-1',
        email: 'dev@example.com',
      },
    });
    mocks.createServerSupabaseClient.mockReturnValue({
      name: 'user-client',
    });
    mocks.createServerSupabaseServiceRoleClient.mockReturnValue({
      name: 'admin-client',
    });
    mocks.createSupabaseWatchlistRepository.mockReturnValue({
      name: 'repository',
    });
    mocks.listUserWatchlists.mockResolvedValue([
      {
        canEdit: true,
        id: 'personal-watchlist-1',
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'user-1',
      },
    ]);
  });

  it('renders the signed-in user watchlist overview from a user-scoped repository client', async () => {
    mocks.listPersonalWatchlistItems.mockResolvedValue([
      {
        id: 'watchlist-item-1',
        addedAt: '2026-06-13T05:00:00.000Z',
        movie: {
          id: 42,
          tmdbId: 603,
          title: 'The Matrix',
          releaseDate: '1999-03-31',
          overview: 'A hacker discovers the truth.',
          posterPath: '/matrix.jpg',
        },
      },
    ]);

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup.match(/<h1/g)).toHaveLength(1);
    expect(markup).toMatch(/<h1[^>]*>Watchlists<\/h1>/);
    expect(markup).toContain('Your lists');
    expect(markup).toContain('My watchlist');
    expect(markup).toContain('The Matrix');
    expect(markup).toContain('Mar 31, 1999');
    expect(markup).toContain('Remove');
    expect(markup).not.toContain('dev@example.com');
    expect(markup).not.toMatch(/Supabase|Signed in as|overview/i);
    expect(mocks.createServerSupabaseClient).toHaveBeenCalledWith('access-token');
    expect(mocks.createSupabaseWatchlistRepository).toHaveBeenCalledWith({
      userClient: { name: 'user-client' },
      adminClient: { name: 'admin-client' },
    });
    expect(mocks.listPersonalWatchlistItems).toHaveBeenCalledWith({
      repository: { name: 'repository' },
      userId: 'user-1',
    });
    expect(mocks.listUserWatchlists).toHaveBeenCalledWith({
      repository: { name: 'repository' },
      userId: 'user-1',
    });
  });

  it('renders shared watchlists alongside the personal watchlist overview', async () => {
    mocks.listUserWatchlists.mockResolvedValue([
      {
        canEdit: true,
        id: 'personal-watchlist-1',
        kind: 'personal',
        name: 'My watchlist',
        ownerUserId: 'user-1',
      },
      {
        canEdit: true,
        id: 'shared-watchlist-1',
        kind: 'shared',
        name: 'Friday movie night',
        ownerUserId: 'user-1',
      },
    ]);
    mocks.listPersonalWatchlistItems.mockResolvedValue([]);

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toContain('Friday movie night');
    expect(markup).toContain('Shared');
    expect(markup).toContain('Your watchlist is empty');
    expect(markup).toContain('Search for a movie and add it');
  });

  it('keeps personal watchlist management available when only the overview query fails', async () => {
    mocks.listUserWatchlists.mockRejectedValue(
      new SupabaseEnvironmentError('Missing required Supabase environment variable: SUPABASE_URL'),
    );
    mocks.listPersonalWatchlistItems.mockResolvedValue([
      {
        id: 'watchlist-item-1',
        addedAt: '2026-06-13T05:00:00.000Z',
        movie: {
          id: 42,
          tmdbId: 603,
          title: 'The Matrix',
          releaseDate: '1999-03-31',
          overview: 'A hacker discovers the truth.',
          posterPath: '/matrix.jpg',
        },
      },
    ]);

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toContain('We couldn’t load your lists');
    expect(markup).toContain('Refresh the page to try again.');
    expect(markup).toContain('The Matrix');
    expect(markup).toContain('Remove');
    expect(markup).toContain('My watchlist');
    expect(markup).not.toContain('Supabase');
  });

  it('renders the personal items error while keeping the overview available', async () => {
    mocks.listPersonalWatchlistItems.mockRejectedValue(
      new WatchlistAccessError('Watchlist access denied.'),
    );

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toContain('We couldn’t load your movies');
    expect(markup).toContain('Refresh the page to try again.');
    expect(markup).toContain('Friday movie night');
    expect(markup).not.toContain('The Matrix');
    expect(markup).not.toContain('access denied');
  });
});
