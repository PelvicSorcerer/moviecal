import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ACCOUNT_PATH } from '../../lib/auth/account-deletion-web';
import { getOptionalUser } from '../../lib/auth/session';
import { ButtonLink, Card, PageHeader, TextLink } from '../ui';
import { ForgetAccount } from './forget-account';

export const metadata: Metadata = {
  title: 'Account deleted',
  description: 'Your moviecal account was deleted.',
  robots: { index: false },
};

const APPLE_STEPS_URL = 'https://support.apple.com/en-us/102571';
const GOOGLE_CONNECTIONS_URL = 'https://myaccount.google.com/connections';

export default async function AccountDeletedPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Someone who is signed in has an account, however they got here.
  if (await getOptionalUser()) {
    redirect(ACCOUNT_PATH);
  }

  const { apple, google } = (await searchParams) ?? {};

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <ForgetAccount />
      <PageHeader title="Your account was deleted" description="You’re signed out." />
      <div className="mt-6 flex flex-col gap-4 text-sm text-ink">
        <p>If you added your calendar link to a calendar app, you can remove it there.</p>
        {apple === 'revoked' ? <p>moviecal no longer has access to your Apple account.</p> : null}
        {apple === 'manual' ? (
          <p>
            moviecal may still be listed in your Apple account.{' '}
            <TextLink href={APPLE_STEPS_URL}>Follow Apple’s steps</TextLink> to remove it.
          </p>
        ) : null}
        {google === 'connected' ? (
          <p>
            moviecal may still be listed in your Google Account. You can{' '}
            <TextLink href={GOOGLE_CONNECTIONS_URL}>remove it there</TextLink>.
          </p>
        ) : null}
      </div>
      <ButtonLink href="/" fullWidth className="mt-6">Go to the home page</ButtonLink>
    </Card>
  );
}
