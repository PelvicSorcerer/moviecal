import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { listPeopleForPage } from '../../../../lib/api/vote-routes-web';
import { requireAuthenticatedPageSession } from '../../../../lib/auth/session';
import { VoteError } from '../../../../lib/watchlist-vote/errors';
import { VotePageClient } from '../../tonight/vote-page-client';

export const metadata: Metadata = {
  title: 'Pick for tonight',
  description: 'Choose a movie to watch tonight with the people on a shared list.',
};

export default async function TonightPage({ params }: { params: Promise<{ watchlistId: string }> }) {
  const { watchlistId } = await params;
  const { accessToken, user } = await requireAuthenticatedPageSession(
    `/watchlist/${encodeURIComponent(watchlistId)}/tonight`,
  );

  try {
    await listPeopleForPage({ accessToken, userId: user.id }, watchlistId);
  } catch (error) {
    // The same for a list that never was, a private one, and one the visitor isn't on.
    if (error instanceof VoteError && error.code === 'list_not_found') notFound();
    // For anything else, the page below says that it couldn't load, and tries again.
  }

  return <VotePageClient key={watchlistId} accountId={user.id} listId={watchlistId} />;
}
