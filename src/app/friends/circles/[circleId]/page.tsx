import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { requireFriendsPageActor } from '../../../../lib/api/friends-web';
import { getCircleAndInvite, listCountableLists } from '../../../../lib/friends';
import { CirclePageClient } from '../../circle/circle-page-client';
import { circleHref } from '../../circle-href';

export const metadata: Metadata = {
  title: 'Friends circle',
  description: 'Who is in your friends circle, its invite link, and which of your lists to compare.',
};

export default async function CirclePage({ params }: { params: Promise<{ circleId: string }> }) {
  const { circleId } = await params;
  const actor = { ...await requireFriendsPageActor(circleHref(circleId)), circleId };
  const [{ circle, hasInvite }, lists] = await Promise.all([
    getCircleAndInvite(actor),
    listCountableLists(actor).catch(() => null),
  ]);

  // The same for a circle that doesn't exist and one the visitor isn't in.
  if (!circle) {
    redirect('/friends?notice=gone');
  }

  return (
    <CirclePageClient
      // Another circle's page starts afresh.
      key={circle.id}
      accountId={actor.userId}
      initialCircle={circle}
      initialHasInvite={hasInvite}
      initialLists={lists}
    />
  );
}
