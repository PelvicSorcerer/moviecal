import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { requireFriendsPageActor } from '../../../lib/api/friends-web';
import { getCircleAndInvite, listCountableLists } from '../../../lib/friends';
import { CirclePageClient } from './circle-page-client';

export const metadata: Metadata = {
  title: 'Friends circle',
  description: 'Who is in your friends circle, its invite link, and which of your lists to compare.',
};

export default async function CirclePage() {
  const actor = await requireFriendsPageActor('/friends/circle');
  const [{ circle, hasInvite }, lists] = await Promise.all([
    getCircleAndInvite(actor),
    listCountableLists({ ...actor, circleId: null }).catch(() => null),
  ]);

  if (!circle) {
    redirect('/friends');
  }

  return (
    <CirclePageClient
      accountId={actor.userId}
      initialCircle={circle}
      initialHasInvite={hasInvite}
      initialLists={lists}
    />
  );
}
