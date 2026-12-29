import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import type { FriendsActor } from '../../../../lib/api/friends';
import { getOptionalFriendsPageActor } from '../../../../lib/api/friends-web';
import { getAuthOptions } from '../../../../lib/auth/options';
import { FriendsError, readInvite, type CircleInvitation } from '../../../../lib/friends';
import { OpenInviteInApp } from '../../../open-invite-in-app';
import { ButtonLink, Card, PageHeader } from '../../../ui';
import { circleHref } from '../../circle-href';
import { MOST_CIRCLES, TOO_MANY_CIRCLES } from '../../friends-requests';
import { WhatFriendsSee } from '../../what-friends-see';
import { JoinCircleForm } from './join-circle-form';

export const metadata: Metadata = {
  title: 'Friends circle invite',
  description: 'Join a friends circle on moviecal.',
  // The URL is a bearer secret. This repeats the middleware's Referrer-Policy
  // header inside the document, and keeps the page out of search indexes.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

type Invite =
  | { kind: 'failed' }
  | { kind: 'unavailable' }
  | { kind: 'found'; invitation: CircleInvitation };

/** What the link leads to for someone signed in. Joins nothing. */
async function openInvite(actor: FriendsActor, token: string): Promise<Invite> {
  try {
    return { kind: 'found', invitation: await readInvite({ ...actor, token }) };
  } catch (error) {
    // Never thrown on or logged: a database error can contain the link's hash.
    return error instanceof FriendsError && error.code === 'invite_unavailable'
      ? { kind: 'unavailable' }
      : { kind: 'failed' };
  }
}

function describeMembers(names: string[]): string {
  if (names.length === 1) return `${names[0]} uses it to find movies you both want to see.`;

  const others = names.slice(0, -1).join(', ');
  const comma = names.length > 2 ? ',' : '';

  return `${others}${comma} and ${names[names.length - 1]} use it to find movies they all want to see.`;
}

function InviteLayout({ title, description, children }: {
  children: ReactNode;
  description: string;
  title: string;
}) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6 [overflow-wrap:anywhere]">
      <PageHeader title={title} description={description} />
      {children}
    </div>
  );
}

/** The same for any link: the circle is looked up only for someone signed in. */
function SignedOutInvite({ invitePath, signUp }: { invitePath: string; signUp: boolean }) {
  const next = `?next=${encodeURIComponent(invitePath)}`;

  return (
    <InviteLayout
      title="You’re invited to a friends circle"
      description="A circle shows you and your friends the movies you both want to see."
    >
      <Card
        as="section"
        title="Sign in to join"
        description="You’ll come back here to see who is in the circle before you join."
      >
        <div className="flex flex-col gap-3">
          <ButtonLink href={`/sign-in${next}`} variant="primary" fullWidth>Sign in</ButtonLink>
          {signUp ? (
            <ButtonLink href={`/sign-up${next}`} fullWidth>Create an account</ButtonLink>
          ) : null}
        </div>
      </Card>
      <Card as="section" title="What friends see" description="You can leave a circle at any time.">
        <WhatFriendsSee />
      </Card>
      <OpenInviteInApp invitePath={invitePath} selectOnFailure />
    </InviteLayout>
  );
}

/** Where a circle's invite link leads in a browser. Opening it never joins. */
export default async function FriendsInvitePage(
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const invitePath = `/friends/join/${token}`;
  const actor = await getOptionalFriendsPageActor();

  if (!actor) {
    return <SignedOutInvite invitePath={invitePath} signUp={(await getAuthOptions()).signUp} />;
  }

  const invite = await openInvite(actor, token);

  if (invite.kind === 'unavailable') {
    return (
      <InviteLayout
        title="This invite isn’t available"
        description="The link may have expired or been replaced. Ask the person who sent it for a new one."
      >
        <div><ButtonLink href="/friends">Go to Friends</ButtonLink></div>
      </InviteLayout>
    );
  }

  if (invite.kind === 'failed') {
    return (
      <InviteLayout
        title="We couldn’t check this invite"
        description="Something went wrong on our side. Reload this page to try again."
      >
        <div><ButtonLink href="/friends">Go to Friends</ButtonLink></div>
      </InviteLayout>
    );
  }

  const { circle, joinedCircleId, ownCircleCount } = invite.invitation;

  if (joinedCircleId) redirect(circleHref(joinedCircleId));

  if (ownCircleCount >= MOST_CIRCLES) {
    return (
      <InviteLayout
        title={`You can’t join ${circle.name} yet`}
        description={`${TOO_MANY_CIRCLES} Then open this link again.`}
      >
        <div><ButtonLink href="/friends">Go to Friends</ButtonLink></div>
      </InviteLayout>
    );
  }

  return (
    <InviteLayout title={`Join ${circle.name}?`} description={describeMembers(circle.memberNames)}>
      <Card as="section" title="Join this circle">
        <JoinCircleForm token={token}><WhatFriendsSee /></JoinCircleForm>
      </Card>
      <OpenInviteInApp invitePath={invitePath} selectOnFailure />
    </InviteLayout>
  );
}
