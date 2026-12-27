import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';

import { requireAuthenticatedPageSession } from '../../../../lib/auth/session';
import { resolveE2EWatchlistInvite } from '../../../../lib/e2e/shared-watchlists';
import { hasE2EAuthenticatedSession } from '../../../../lib/e2e/fixtures';
import { isIosBrowser } from '../../../../lib/ios-app';
import {
  resolveWatchlistInvite,
} from '../../../../lib/watchlist';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../lib/supabase/watchlist';
import { WatchlistInvitePageClient } from './watchlist-invite-page-client';

export const metadata: Metadata = {
  title: 'Watchlist invite',
  description: 'Join a shared movie list on moviecal.',
  // The URL is a bearer secret. This repeats the middleware's Referrer-Policy
  // header inside the document, and keeps the page out of search indexes.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function WatchlistInvitePage(
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const { accessToken } = await requireAuthenticatedPageSession(
    `/watchlist/invite/${token}`,
  );
  const cookieStore = await cookies();
  let watchlistId: string | null = null;
  let watchlistName: string | null = null;

  if (hasE2EAuthenticatedSession(cookieStore)) {
    const resolvedInvite = resolveE2EWatchlistInvite(cookieStore, token);

    if (resolvedInvite) {
      watchlistId = resolvedInvite.watchlist.id;
      watchlistName = resolvedInvite.watchlist.name;
    }
  } else {
    const repository = createSupabaseWatchlistRepository({
      userClient: createServerSupabaseClient(accessToken),
      adminClient: createServerSupabaseServiceRoleClient(),
    });
    const resolvedInvite = await resolveWatchlistInvite({
      repository,
      token,
    });

    if (resolvedInvite) {
      watchlistId = resolvedInvite.watchlist.id;
      watchlistName = resolvedInvite.watchlist.name;
    }
  }

  return (
    <WatchlistInvitePageClient
      canAccept={watchlistId !== null}
      offerApp={isIosBrowser((await headers()).get('user-agent'))}
      token={token}
      watchlistId={watchlistId}
      watchlistName={watchlistName}
    />
  );
}
