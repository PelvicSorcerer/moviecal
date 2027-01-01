import type { Metadata } from 'next';
import { cookies } from 'next/headers';

import {
  getAccountDeletionPreview,
  type AccountDeletionPreview,
  type OwnedSharedList,
} from '../../../lib/auth/account-deletion';
import { ACCOUNT_PATH, type AccountDeletionProblem } from '../../../lib/auth/account-deletion-web';
import { requireAuthenticatedPageSession } from '../../../lib/auth/session';
import { getE2EAccountDeletionPreview } from '../../../lib/e2e/account-deletion';
import { hasE2EAuthenticatedSession } from '../../../lib/e2e/fixtures';
import { createServerSupabaseClient } from '../../../lib/supabase/server';
import { SavedSeats } from '../../best-seats/saved-seats';
import { Alert, Card, PageHeader, TextLink } from '../../ui';
import DeleteAccount from './delete-account';
import HomeZip from './home-zip';

export const metadata: Metadata = {
  title: 'Account',
  description: 'See which account you are signed in to, set your home ZIP code and your best seats, or delete your account.',
  // Someone can arrive from an invite page, whose no-referrer policy would stay
  // in force and blank the Origin that deleting requires.
  referrer: 'strict-origin-when-cross-origin',
};

const problems: Record<AccountDeletionProblem, string> = {
  'apple-different': 'That Apple account doesn’t sign in to this moviecal account, so nothing was deleted. Try again with the right one, or choose “Delete without Apple”.',
  'apple-unavailable': 'We can’t reach Apple right now, so nothing was deleted. Try again later, or choose “Delete without Apple”.',
  'apple-unfinished': 'Confirming with Apple didn’t finish, so nothing was deleted. Try again, or choose “Delete without Apple”.',
  failed: 'We couldn’t delete your account just now. Please try again in a little while.',
};

function SharedList({ list }: { list: OwnedSharedList }) {
  const link = <TextLink href={`/watchlist/${list.id}`}>{list.name}</TextLink>;

  return (
    <li className="[overflow-wrap:anywhere]">
      {list.nextOwnerEmail ? (
        <>
          {link} passes to <strong className="font-semibold">{list.nextOwnerEmail}</strong>, who becomes
          its owner.
        </>
      ) : (
        <>{link} is deleted, because nobody else has joined it.</>
      )}
    </li>
  );
}

function SharedLists({ lists }: { lists: OwnedSharedList[] }) {
  return (
    <section className="mt-6">
      <h3 className="font-semibold">Shared lists you own</h3>
      <ul className="mt-2 flex list-disc flex-col gap-2 pl-5">
        {lists.map((list) => <SharedList key={list.id} list={list} />)}
      </ul>
      {lists.some(({ nextOwnerEmail }) => nextOwnerEmail) ? (
        <p className="mt-3">
          A new owner will be able to see the email address of everyone on the list. If you don’t want
          that, open the list and delete it before you delete your account.
        </p>
      ) : null}
    </section>
  );
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAuthenticatedPageSession(ACCOUNT_PATH);
  const cookieStore = await cookies();
  const preview: AccountDeletionPreview = hasE2EAuthenticatedSession(cookieStore)
    ? getE2EAccountDeletionPreview(cookieStore)
    : await getAccountDeletionPreview(session.user, createServerSupabaseClient(session.accessToken));
  const error = (await searchParams)?.error;
  const problem = typeof error === 'string' && Object.keys(problems).includes(error)
    ? problems[error as AccountDeletionProblem]
    : null;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Account"
        description={preview.email ? (
          <>
            Signed in as{' '}
            <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{preview.email}</strong>
          </>
        ) : undefined}
      />

      {problem ? <Alert tone="error">{problem}</Alert> : null}

      <Card
        as="section"
        title="Showtimes"
        description={(
          <>
            Showtimes starts from your home ZIP, and your lists offer it only for movies playing near
            there. After you save a new ZIP, your lists usually catch up within a minute, but it can take
            until the next morning or longer. Your home ZIP is saved with your account, and other people
            can’t see it.
          </>
        )}
      >
        <HomeZip />
      </Card>

      <Card
        as="section"
        title="Best seats"
        description="The rows you like in each theater’s auditoriums. Only you can see them."
      >
        <SavedSeats />
      </Card>

      <Card as="section" title="Delete account" description="This deletes your account for good. It can’t be undone.">
        <div className="text-sm text-ink">
          <h3 className="font-semibold">What is deleted</h3>
          <ul className="mt-2 flex list-disc flex-col gap-2 pl-5">
            <li>Your account and the ways you sign in to it.</li>
            <li>Your own watchlist, and which movies you’ve marked as watched.</li>
            <li>Your place in every friends circle, and your name there.</li>
            <li>Your home ZIP code, if you saved one.</li>
            <li>Your best seats, if you saved any.</li>
            <li>Your calendar link. Calendars that use it stop updating.</li>
          </ul>

          {preview.ownedSharedLists.length > 0 ? <SharedLists lists={preview.ownedSharedLists} /> : null}

          <h3 className="mt-6 font-semibold">Lists other people own</h3>
          <p className="mt-2">
            You’re taken off them. Movies you added stay, with nothing showing that you added them.
          </p>
        </div>
        <div className="mt-6 border-t border-line pt-4">
          <DeleteAccount accountId={session.user.id} usesApple={preview.usesApple} />
        </div>
      </Card>
    </div>
  );
}
