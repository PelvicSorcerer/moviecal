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

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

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

  async function renderPage(overrides?: Parameters<typeof createPageRepository>[0]) {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(createPageRepository(overrides));
    const { default: WatchlistPage } = await import('../src/app/watchlist/(index)/page');

    return renderToStaticMarkup(await WatchlistPage());
  }

  it('lists every list with its counts, and no movies', async () => {
    const markup = await renderPage();

    expect(markup.match(/<h1/g)).toHaveLength(1);
    expect(markup).toMatch(/<h1[^>]*>Watchlists<\/h1>/);
    expect(markup).toContain(`href="/watchlist/${TEST_WATCHLIST_IDS.PERSONAL}"`);
    expect(markup).toContain('1 to watch');
    expect(markup).toContain(`href="/watchlist/${TEST_WATCHLIST_IDS.SHARED}"`);
    expect(markup).toContain('No movies yet');
    expect(markup).not.toContain('The Matrix');
    expect(markup).not.toContain('dev@example.com');
    expect(mocks.createServerSupabaseClient).toHaveBeenCalledWith('access-token');
  });

  it.each(['listItemsForWatchlist', 'listWatchedMovies'] as const)(
    'keeps the lists usable without counts when %s fails',
    async (method) => {
      const markup = await renderPage({
        async [method]() {
          throw new WatchlistDataError('Supabase request failed.');
        },
      });

      expect(markup).toContain('My watchlist');
      expect(markup).toContain('Friday movie night');
      expect(markup).not.toMatch(/to watch|No movies yet|couldn’t|Supabase/);
    },
  );

  it.each(['listWatchlistsForUser', 'ensurePersonalWatchlist'] as const)(
    'shows a plain error when %s fails',
    async (method) => {
      const markup = await renderPage({
        async [method]() {
          throw new WatchlistDataError('Supabase request failed.');
        },
      });

      expect(markup).toContain('We couldn’t load your lists');
      expect(markup).toContain('Refresh the page to try again.');
      expect(markup).not.toContain('Supabase');
    },
  );
});
