import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { requireFriendsPageActor } from '../../../lib/api/friends-web';
import { getCircleAndInvite } from '../../../lib/friends';
import { CirclePageClient } from './circle-page-client';

export const metadata: Metadata = {
  title: 'Friends circle',
  description: 'Who is in your friends circle, and its invite link.',
};

export default async function CirclePage() {
  const { circle, hasInvite } = await getCircleAndInvite(
    await requireFriendsPageActor('/friends/circle'),
  );

  if (!circle) {
    redirect('/friends');
  }

  return <CirclePageClient initialCircle={circle} initialHasInvite={hasInvite} />;
}
