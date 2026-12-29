'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { CircleAndInvite, CircleInvite, CircleView, CountableList } from '../../../lib/friends';
import { Alert, Badge, Button, Card, PageHeader, TextField } from '../../ui';
import {
  NAME_LIMITS,
  describeProblem,
  mayHaveWorked,
  sendFriends,
  type FriendsProblem,
} from '../friends-requests';
import { Disclosure, NameForm, Question } from './disclosure';
import { ListsThatCount } from './lists-that-count';

type Member = CircleView['members'][number];
type CircleAnswer = { circle: CircleView | null };

// The questions, notices and errors are the app's (CircleView.swift, FriendsViewModel.swift).
const DEAD_LINK_NOTE = ' The link you had may no longer work.';
const REPLACE_MESSAGE =
  'Any link you sent before stops working right away. Everyone in the circle stays.';
const REMOVE_MESSAGE =
  'They leave the circle right away. Any invite link you sent stops working, so they can’t use it to come back.';

function describeLeaving({ isInCharge, members }: CircleView): string {
  if (members.length === 1) return 'You’re the only one here, so the circle is deleted.';

  const next = isInCharge ? ` ${members[1].name} will be in charge.` : '';

  return `Your friends stop seeing you here right away.${next} To come back, you need an invite link.`;
}

const formatExpiry = (expiresAt: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date(expiresAt));

/** The new link, which nothing can show again after this page is left. */
function NewInvite({ invite }: { invite: CircleInvite }) {
  const [feedback, setFeedback] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.inviteUrl);
      setFeedback('Link copied.');
    } catch {
      setFeedback('That didn’t copy. Select the link and copy it yourself.');
    }
  }

  return (
    <div className="mb-4 flex flex-col gap-3">
      <TextField
        label="Your new invite link"
        readOnly
        value={invite.inviteUrl}
        hint={`Copy it now. It won’t be shown again. It works until ${formatExpiry(invite.expiresAt)}.`}
        onFocus={(event) => event.target.select()}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button autoFocus variant="primary" onClick={() => void copy()}>Copy link</Button>
        <p role="status" className="text-sm text-muted">{feedback}</p>
      </div>
    </div>
  );
}

/** Who is in the circle, inviting, the lists that count, names and leaving. */
export function CirclePageClient({ accountId, initialCircle, initialHasInvite, initialLists }: {
  accountId: string;
  initialCircle: CircleView;
  initialHasInvite: boolean;
  /** Null when they couldn't be loaded. */
  initialLists: CountableList[] | null;
}) {
  const router = useRouter();
  const [circle, setCircle] = useState(initialCircle);
  const [hasInvite, setHasInvite] = useState(initialHasInvite);
  const [invite, setInvite] = useState<CircleInvite | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const isBusyRef = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  // What was pressed can be far below the message.
  useEffect(() => {
    if (errorMessage) errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [errorMessage]);

  /** Every request names this circle, so that none can act on another. */
  const path = `/circles/${encodeURIComponent(circle.id)}`;
  const you = circle.members.find(({ isYou }) => isYou);

  /** Runs one change at a time. It returns true when the person is being taken to another page. */
  async function act(work: () => Promise<boolean | void>) {
    if (isBusyRef.current) return;

    isBusyRef.current = true;
    setIsBusy(true);
    setNotice(null);
    setErrorMessage(null);

    // The buttons stay off while the other page opens.
    if (await work()) return;

    isBusyRef.current = false;
    setIsBusy(false);
  }

  function goToFriends(why: 'gone' | 'left'): true {
    router.push(`/friends?notice=${why}`);
    router.refresh();

    return true;
  }

  function show(next: CircleView) {
    setCircle(next);
    if (!next.isInCharge) setInvite(null);
    // Otherwise Back and Forward show the pages as they were before.
    router.refresh();
  }

  /** Looks at the circle again. Null when that fails. */
  async function check(): Promise<CircleAndInvite | null> {
    const answer = await sendFriends<CircleAndInvite>('GET', path);

    if (!answer.ok) return null;

    if (answer.data.circle) {
      show(answer.data.circle);
      setHasInvite(answer.data.hasInvite);
    }

    return answer.data;
  }

  /** Says what went wrong, once it is known whether the person is still in the circle. */
  async function fail(problem: FriendsProblem, fallback: string, linkMayBeDead = false) {
    if (problem.code === 'access_denied') {
      const now = await check();

      if (now && !now.circle) return goToFriends('gone');
    }

    if (linkMayBeDead) setInvite(null);
    setErrorMessage(describeProblem(problem, fallback) + (linkMayBeDead ? DEAD_LINK_NOTE : ''));
  }

  const rename = (what: 'circle' | 'you', name: string, close: () => void) => act(async () => {
    const answer = await sendFriends<CircleAnswer>(
      'PATCH', what === 'you' ? `${path}/me` : path, { name },
    );
    const fallback = what === 'you'
      ? 'We couldn’t change your name. Try again.'
      : 'We couldn’t rename the circle. Try again.';

    if (!answer.ok) return fail(answer.problem, fallback);
    // Someone took them out in between.
    if (!answer.data.circle) return goToFriends('gone');

    show(answer.data.circle);
    setNotice(what === 'you' ? 'Your name was changed.' : 'The circle was renamed.');
    close();
  });

  const makeLink = (close?: () => void) => act(async () => {
    const hadLink = invite !== null;
    const answer = await sendFriends<CircleInvite>('POST', `${path}/invite`);

    if (answer.ok) {
      setNotice(hasInvite
        ? 'Your new invite link is ready. The old one no longer works.'
        : 'Your invite link is ready.');
      setInvite(answer.data);
      setHasInvite(true);
    } else {
      const mayHaveReplaced = mayHaveWorked(answer.problem);

      if (mayHaveReplaced) setHasInvite(true);
      if (await fail(
        answer.problem, 'We couldn’t make an invite link. Try again.', hadLink && mayHaveReplaced,
      )) return true;
    }

    close?.();
  });

  const remove = (member: Member, close: () => void) => act(async () => {
    const answer = await sendFriends<{ invite: CircleInvite | null }>(
      'DELETE', `${path}/members/${member.id}`,
    );
    const goneNotice = `${member.name} is no longer in the circle.`;

    if (answer.ok) {
      show({ ...circle, members: circle.members.filter(({ id }) => id !== member.id) });
      setInvite(answer.data.invite);
      setHasInvite(answer.data.invite !== null);
      setNotice(goneNotice + (answer.data.invite
        ? ' There’s a new invite link, and the old one no longer works.' : ''));
      return;
    }

    const linkMayBeDead = invite !== null && mayHaveWorked(answer.problem);
    // Tells someone who is gone after all from someone still there.
    const now = await check();

    if (now && !now.circle) return goToFriends('gone');

    if (now?.circle && !now.circle.members.some(({ id }) => id === member.id)) {
      if (linkMayBeDead) setInvite(null);
      setNotice(goneNotice + (linkMayBeDead ? DEAD_LINK_NOTE : ''));
      return;
    }

    if (await fail(
      answer.problem, `We couldn’t remove ${member.name}. Try again.`, linkMayBeDead,
    )) return true;
    close();
  });

  const leave = (close: () => void) => act(async () => {
    const answer = await sendFriends('DELETE', `${path}/me`);

    if (answer.ok) return goToFriends('left');

    // They may have left, with only the answer lost.
    const now = await check();

    if (now && !now.circle) return goToFriends('left');
    if (await fail(
      answer.problem, 'We couldn’t take you out of the circle. Try again.',
    )) return true;
    close();
  });

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader title={circle.name} back={{ href: '/friends', label: 'Friends' }} />

      <div aria-live="polite" className="empty:-mb-6">
        {notice ? <Alert tone="success" role={undefined}>{notice}</Alert> : null}
      </div>
      {errorMessage ? <div ref={errorRef}><Alert tone="error">{errorMessage}</Alert></div> : null}

      <Card
        as="section"
        flush
        title="Friends"
        description={circle.isInCharge
          ? undefined
          : `To invite someone, ask ${circle.members[0].name}. The person who has been here longest is in charge.`}
      >
        <ul className="divide-y divide-line border-t border-line px-4 sm:px-6">
          {circle.members.map((member, index) => (
            <li
              key={member.id}
              className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{member.name}</p>
                {member.isYou ? <Badge tone="accent">You</Badge> : null}
                {index === 0 ? <Badge>In charge</Badge> : null}
              </div>
              {circle.isInCharge && !member.isYou ? (
                <Disclosure label="Remove" accessibleLabel={`Remove ${member.name}`} className="-mr-4">
                  {(close) => (
                    <Question
                      title={`Remove ${member.name}?`}
                      message={REMOVE_MESSAGE}
                      confirmLabel="Yes, remove"
                      busyLabel="Removing…"
                      isBusy={isBusy}
                      onCancel={close}
                      onConfirm={() => void remove(member, close)}
                    />
                  )}
                </Disclosure>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {circle.isInCharge ? (
        <Card
          as="section"
          title="Invite link"
          description="One link works for everyone, for 7 days. Anyone who has it can join, so send it only to friends."
        >
          {invite ? <NewInvite key={invite.inviteUrl} invite={invite} /> : null}
          {hasInvite ? (
            <>
              <p className="mb-4 text-sm text-muted">
                {invite ? '' : 'Your circle has an invite link. It was shown only once, when it was made. '}
                A new link replaces the old one.
              </p>
              <div className="flex flex-wrap gap-3">
                <Disclosure label="Replace invite link" variant="secondary">
                  {(close) => (
                    <Question
                      title="Make a new invite link?"
                      message={REPLACE_MESSAGE}
                      confirmLabel="Make new link"
                      busyLabel="Replacing…"
                      isBusy={isBusy}
                      onCancel={close}
                      onConfirm={() => void makeLink(close)}
                    />
                  )}
                </Disclosure>
              </div>
            </>
          ) : (
            <Button variant="primary" disabled={isBusy} onClick={() => void makeLink()}>
              Create invite link
            </Button>
          )}
        </Card>
      ) : null}

      <ListsThatCount
        circlePath={path}
        initialLists={initialLists}
        onGone={() => goToFriends('gone')}
        place={{ accountId, memberId: you?.id ?? '' }}
      />

      <Card as="section" flush title="Circle settings">
        <ul className="divide-y divide-line border-t border-line px-4 sm:px-6 [&>li]:flex [&>li]:flex-wrap [&>li]:py-2">
          <li>
            <Disclosure label="Change your name" className="-ml-4">
              {(close) => (
                <NameForm
                  label="Your name"
                  hint="Friends in the circle see this name."
                  limit={NAME_LIMITS.person}
                  initialName={you?.name ?? ''}
                  isBusy={isBusy}
                  onCancel={close}
                  onSave={(name) => void rename('you', name, close)}
                />
              )}
            </Disclosure>
          </li>
          {circle.isInCharge ? (
            <li>
              <Disclosure label="Rename circle" className="-ml-4">
                {(close) => (
                  <NameForm
                    label="Circle’s name"
                    hint="Everyone in the circle sees the new name."
                    limit={NAME_LIMITS.circle}
                    initialName={circle.name}
                    isBusy={isBusy}
                    onCancel={close}
                    onSave={(name) => void rename('circle', name, close)}
                  />
                )}
              </Disclosure>
            </li>
          ) : null}
          <li>
            <Disclosure label="Leave circle" className="-ml-4">
              {(close) => (
                <Question
                  title={`Leave ${circle.name}?`}
                  message={describeLeaving(circle)}
                  confirmLabel="Yes, leave"
                  busyLabel="Leaving…"
                  isBusy={isBusy}
                  onCancel={close}
                  onConfirm={() => void leave(close)}
                />
              )}
            </Disclosure>
          </li>
        </ul>
      </Card>
    </div>
  );
}
