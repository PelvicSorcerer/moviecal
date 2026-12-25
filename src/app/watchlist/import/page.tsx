import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import { requireAuthenticatedPageSession } from '../../../lib/auth/session';
import { E2E_USER, readE2EWatchlists } from '../../../lib/e2e/fixtures';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../lib/supabase/watchlist';
import { listUserWatchlists, type WatchlistSummary } from '../../../lib/watchlist';
import { Alert, PageHeader } from '../../ui';
import { ImportClient } from './import-client';

export const metadata: Metadata = {
  title: 'Import a list',
  description: 'Paste a list of movie titles and save them to a watchlist.',
};

export default async function ImportPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const requested = (await searchParams)?.list;
  const { accessToken, user } = await requireAuthenticatedPageSession('/watchlist/import');
  let watchlists: WatchlistSummary[] | null = null;

  if (user.id === E2E_USER.id) {
    watchlists = readE2EWatchlists(await cookies());
  } else {
    try {
      watchlists = await listUserWatchlists({
        repository: createSupabaseWatchlistRepository({
          userClient: createServerSupabaseClient(accessToken),
          adminClient: createServerSupabaseServiceRoleClient(),
        }),
        userId: user.id,
      });
    } catch {
      watchlists = null;
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Import a list"
        description="Paste movie titles, check the matches, then save them to a watchlist."
        back={{ href: '/watchlist', label: 'Watchlists' }}
      />
      {watchlists ? (
        <ImportClient
          watchlists={watchlists.filter((watchlist) => watchlist.canEdit)}
          initialWatchlistId={typeof requested === 'string' ? requested : null}
        />
      ) : (
        <Alert tone="error" title="We couldn’t load your watchlists">
          Refresh the page to try again.
        </Alert>
      )}
    </div>
  );
}
