import type { Metadata } from 'next';

import { CopyInviteLink } from '../../../open-invite-in-app';
import { Card, PageHeader } from '../../../ui';
import { WhatFriendsSee } from '../../what-friends-see';

export const metadata: Metadata = {
  title: 'Friends circle invite',
  description: 'Join a friends circle in the MovieCal iPhone app.',
  // The URL is a bearer secret. This repeats the middleware's Referrer-Policy
  // header inside the document, and keeps the page out of search indexes.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

const STEPS = [
  'Copy this invite on your iPhone.',
  'In the MovieCal app, go to Friends and tap Join a Circle.',
  'Paste the link. You’ll see who is in the circle before you join.',
];

/**
 * Where a circle's invite link leads in a browser. Circles are only in the app,
 * so this says how to join there. It never looks the link up: the page is the
 * same for any link, and says nothing about the circle.
 */
export default async function FriendsInvitePage(
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6">
      <PageHeader
        title="You’re invited to a friends circle"
        description="A circle shows you and your friends the movies you both want to see. Circles are in the MovieCal iPhone app."
      />

      <Card as="section" title="Join in the app">
        <ol className="mb-4 flex list-decimal flex-col gap-2 pl-5 text-sm text-ink">
          {STEPS.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <CopyInviteLink invitePath={`/friends/join/${token}`} variant="primary" selectOnFailure />
      </Card>

      <Card
        as="section"
        title="Don’t have the app?"
        description="It isn’t in the App Store yet. Ask the friend who sent you this link how to get it."
      />

      <Card as="section" title="What friends see" description="You can leave a circle at any time.">
        <WhatFriendsSee />
      </Card>
    </div>
  );
}
