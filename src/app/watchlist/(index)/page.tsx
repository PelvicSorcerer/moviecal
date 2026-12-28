import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import { requireAuthenticatedPageSession } from '../../../lib/auth/session';
import {
  E2E_USER,
  readE2EWatchedMovies,
  readE2EWatchlistItemsForWatchlist,
  readE2EWatchlists,
} from '../../../lib/e2e/fixtures';
import { isNewAccount } from '../../../lib/new-account';
import { createServerSupabaseClient, createServerSupabaseServiceRoleClient } from '../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../lib/supabase/watchlist';
import {
  listUserWatchlists,
  listWatchlistOverviewSummaries,
  summarizeWatchlistItems,
  type WatchlistOverviewSummary,
  type WatchlistSummary,
} from '../../../lib/watchlist';
import { ButtonLink, PageHeader } from '../../ui';
import { WatchlistPageClient } from '../watchlist-page-client';

export const metadata: Metadata = {
  title: 'Watchlists',
  description: 'Your movie watchlists, and the lists you share with other people.',
};

export default async function WatchlistPage() {
  const { user, accessToken } = await requireAuthenticatedPageSession('/watchlist');
  const today = new Date().toISOString().slice(0, 10);
  let watchlists: WatchlistSummary[] = [];
  let summaries: Record<string, WatchlistOverviewSummary> = {};
  let loadFailed = false;

  if (user.id === E2E_USER.id) {
    const cookieStore = await cookies();
    const watched = readE2EWatchedMovies(cookieStore);
    watchlists = readE2EWatchlists(cookieStore);
    summaries = Object.fromEntries(watchlists.map(({ id }) => [
      id,
      summarizeWatchlistItems(readE2EWatchlistItemsForWatchlist(cookieStore, id), watched, today),
    ]));
  } else {
    const repository = createSupabaseWatchlistRepository({
      userClient: createServerSupabaseClient(accessToken),
      adminClient: createServerSupabaseServiceRoleClient(),
    });

    try {
      watchlists = await listUserWatchlists({ repository, userId: user.id });
    } catch {
      loadFailed = true;
    }

    try {
      summaries = await listWatchlistOverviewSummaries({
        repository,
        today,
        userId: user.id,
        watchlists,
      });
    } catch {
      // The lists still open without their counts, so show them on their own.
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Watchlists"
        description="Your own list, and the lists you share with other people."
        actions={<ButtonLink href="/watchlist/import">Import a list</ButtonLink>}
      />
      <WatchlistPageClient
        accountId={user.id}
        initialSummaries={summaries}
        initialWatchlists={watchlists}
        isNewAccount={isNewAccount(user.created_at)}
        loadFailed={loadFailed}
      />
    </div>
  );
}
