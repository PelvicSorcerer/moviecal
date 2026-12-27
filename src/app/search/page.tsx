import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import { getOptionalPageSession } from '../../lib/auth/session';
import { findE2EUserById, readE2ESavedMovies, readE2EWatchlists } from '../../lib/e2e/fixtures';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../lib/supabase/watchlist';
import {
  listWatchlistsWithSavedMovies,
  type SavedMovies,
  type WatchlistSummary,
} from '../../lib/watchlist';
import { SearchPageClient } from './search-page-client';

export const metadata: Metadata = {
  title: 'Search',
  description: 'Search for movies and add them to your watchlists.',
};

function readQueryParam(
  value: string | string[] | undefined,
): string {
  if (Array.isArray(value)) {
    return value[0]?.trim() ?? '';
  }

  return value?.trim() ?? '';
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const initialQuery = readQueryParam(params.q);
  const listId = readQueryParam(params.list) || undefined;
  const session = await getOptionalPageSession();
  let availableWatchlists: WatchlistSummary[] = [];
  let savedMovies: SavedMovies = {};
  let watchlistLoadFailed = false;

  if (session && findE2EUserById(session.user.id)) {
    const cookieStore = await cookies();
    availableWatchlists = readE2EWatchlists(cookieStore);
    savedMovies = readE2ESavedMovies(cookieStore);
  } else if (session) {
    try {
      ({ savedMovies, watchlists: availableWatchlists } = await listWatchlistsWithSavedMovies({
        repository: createSupabaseWatchlistRepository({
          userClient: createServerSupabaseClient(session.accessToken),
          adminClient: createServerSupabaseServiceRoleClient(),
        }),
        userId: session.user.id,
      }));
    } catch {
      availableWatchlists = [];
      watchlistLoadFailed = true;
    }
  }

  return (
    <SearchPageClient
      initialQuery={initialQuery}
      isAuthenticated={Boolean(session)}
      listId={listId}
      availableWatchlists={availableWatchlists}
      savedMovies={savedMovies}
      watchlistLoadFailed={watchlistLoadFailed}
    />
  );
}
