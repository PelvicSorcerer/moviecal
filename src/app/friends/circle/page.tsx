import { redirect } from 'next/navigation';

import { requireFriendsPageActor } from '../../../lib/api/friends-web';
import { getCircle } from '../../../lib/friends';
import { circleHref } from '../circle-href';

/** Where a circle's page was when people could be in only one. A browser keeps the `#` part. */
export default async function OldCirclePage() {
  const circle = await getCircle(await requireFriendsPageActor('/friends/circle'));

  redirect(circle ? circleHref(circle.id) : '/friends');
}
