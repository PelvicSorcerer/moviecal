import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { WatchlistDataError } from '../src/lib/watchlist';
import {
  buildWatchlistRow,
  buildWatchlistSummary,
  createWatchlistRepository,
} from './support';

const mocks = vi.hoisted(() => ({
  requireAuthenticatedPageSession: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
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

function setupPageSession() {
  mocks.requireAuthenticatedPageSession.mockResolvedValue({
    accessToken: 'access-token',
    user: {
      id: TEST_USER_IDS.OWNER,
      email: 'dev@example.com',
    },
  });
  mocks.createServerSupabaseClient.mockReturnValue({ name: 'user-client' });
  mocks.createServerSupabaseServiceRoleClient.mockReturnValue({
    name: 'admin-client',
  });
}

function createPageRepository(
  overrides: Parameters<typeof createWatchlistRepository>[0] = {},
) {
  return createWatchlistRepository({
    async listItemsForWatchlist(watchlistId) {
      if (watchlistId === TEST_WATCHLIST_IDS.PERSONAL) {
        return [buildWatchlistRow()];
      }

      return [];
    },
    ...overrides,
  });
}

describe('watchlist page integration seam', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupPageSession();
  });

  afterEach(() => {
    vi.resetModules();
  });

  it('renders populated personal and shared watchlist overview states', async () => {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(createPageRepository());

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toMatch(/<h1[^>]*>Watchlists<\/h1>/);
    expect(markup).toContain('Your lists');
    expect(markup).toContain('The Matrix');
    expect(markup).toContain('Friday movie night');
    expect(markup).toContain('Remove');
  });

  it('renders the empty personal watchlist state through the real domain path', async () => {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(
      createPageRepository({
        async listItemsForWatchlist() {
          return [];
        },
      }),
    );

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toContain('Your watchlist is empty');
    expect(markup).toContain('Search for a movie and add it');
    expect(markup).toContain('Friday movie night');
  });

  it('keeps personal watchlist management visible when only the overview query fails', async () => {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(
      createPageRepository({
        async listWatchlistsForUser() {
          throw new Error('Could not load your watchlists right now.');
        },
      }),
    );

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toContain('We couldn’t load your lists');
    expect(markup).toContain('Refresh the page to try again.');
    expect(markup).toContain('The Matrix');
    expect(markup).toContain('My watchlist');
  });

  it('keeps the watchlist overview visible when only personal items fail to load', async () => {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(
      createPageRepository({
        async listItemsForWatchlist(watchlistId) {
          if (watchlistId === TEST_WATCHLIST_IDS.PERSONAL) {
            throw new Error('Could not load your personal watchlist right now.');
          }

          return [];
        },
      }),
    );

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    expect(markup).toContain('We couldn’t load your movies');
    expect(markup).toContain('Refresh the page to try again.');
    expect(markup).toContain('Friday movie night');
    expect(markup).toContain('Your lists');
    expect(markup).not.toContain('The Matrix');
  });

  it('shows both error banners without crashing when ensurePersonalWatchlist fails', async () => {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(
      createPageRepository({
        async ensurePersonalWatchlist() {
          throw new WatchlistDataError('Supabase request failed.');
        },
      }),
    );

    const { default: WatchlistPage } = await import('../src/app/watchlist/page');
    const markup = renderToStaticMarkup(await WatchlistPage());

    // ensurePersonalWatchlist is called by both listUserWatchlists and
    // listPersonalWatchlistItems, so both error banners are shown.
    expect(markup).toContain('We couldn’t load your lists');
    expect(markup).toContain('We couldn’t load your movies');
    expect(markup).not.toContain('Supabase');
    expect(markup).not.toContain('The Matrix');
  });
});
