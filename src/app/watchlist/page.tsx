import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import { requireAuthenticatedPageSession } from '../../lib/auth/session';
import {
  E2E_USER,
  readE2EWatchedMovies,
  readE2EWatchlistItems,
  readE2EWatchlists,
} from '../../lib/e2e/fixtures';
import { createServerSupabaseClient, createServerSupabaseServiceRoleClient } from '../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../lib/supabase/watchlist';
import {
  listPersonalWatchlistItems,
  listUserWatchlists,
  listWatchedMovies,
  type WatchedMovies,
  type WatchlistItem,
  type WatchlistSummary,
} from '../../lib/watchlist';
import { ButtonLink, PageHeader } from '../ui';
import { WatchlistPageClient } from './watchlist-page-client';

const LOAD_ERROR_MESSAGE = 'Refresh the page to try again.';

export const metadata: Metadata = {
  title: 'Watchlists',
  description: 'Your movie watchlists, and the lists you share with other people.',
};

export default async function WatchlistPage() {
  const { user, accessToken } = await requireAuthenticatedPageSession('/watchlist');
  let items: WatchlistItem[] = [];
  let watched: WatchedMovies = {};
  let watchlists: WatchlistSummary[] = [];
  let overviewErrorMessage: string | null = null;
  let personalItemsErrorMessage: string | null = null;

  if (user.id === E2E_USER.id) {
    const cookieStore = await cookies();
    items = readE2EWatchlistItems(cookieStore);
    watched = readE2EWatchedMovies(cookieStore);
    watchlists = readE2EWatchlists(cookieStore);
  } else {
    const repository = createSupabaseWatchlistRepository({
      userClient: createServerSupabaseClient(accessToken),
      adminClient: createServerSupabaseServiceRoleClient(),
    });

    try {
      watchlists = await listUserWatchlists({
        repository,
        userId: user.id,
      });
    } catch {
      overviewErrorMessage = LOAD_ERROR_MESSAGE;
    }

    try {
      const personalItems = await listPersonalWatchlistItems({
        repository,
        userId: user.id,
      });

      watched = await listWatchedMovies({
        items: personalItems,
        repository,
        userId: user.id,
      });
      items = personalItems;
    } catch {
      personalItemsErrorMessage = LOAD_ERROR_MESSAGE;
    }
  }

  const personalWatchlist =
    watchlists.find((watchlist) => watchlist.kind === 'personal') ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Watchlists"
        description="Your own list, and the lists you share with other people."
        actions={<ButtonLink href="/watchlist/import">Import a list</ButtonLink>}
      />
      <WatchlistPageClient
        initialItems={items}
        initialWatched={watched}
        initialWatchlists={watchlists}
        overviewErrorMessage={overviewErrorMessage}
        personalItemsErrorMessage={personalItemsErrorMessage}
        personalWatchlistId={personalWatchlist?.id ?? null}
      />
    </div>
  );
}
