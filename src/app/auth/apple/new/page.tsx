import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { readNewAppleAccount } from '../../../../lib/auth/new-apple-account';
import { Button, ButtonLink, Card, PageHeader } from '../../../ui';

export const metadata: Metadata = {
  title: 'New to moviecal?',
  description: 'Create a moviecal account, or connect Apple to the one you have.',
};

/** Asks someone whose Apple account is new to moviecal whether they are too. */
export default async function NewAppleAccountPage() {
  const account = readNewAppleAccount(await cookies());

  if (!account) {
    redirect('/sign-in');
  }

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Is this your first time here?"
        description="No moviecal account uses this Apple account yet."
      />

      <form action="/auth/apple/create" method="post" className="mt-6">
        <Button type="submit" variant="primary" fullWidth>
          Create my account
        </Button>
      </form>

      <section className="mt-6 border-t border-line pt-6">
        <h2 className="text-lg font-semibold text-ink">Already have an account?</h2>
        <p className="mt-1 text-sm text-muted">
          Connect Apple to it, so your lists stay in one place.
        </p>
        <ButtonLink
          href={`/sign-in?connect=apple&next=${encodeURIComponent(account.nextPath)}`}
          fullWidth
          className="mt-4"
        >
          Connect my existing account
        </ButtonLink>
      </section>
    </Card>
  );
}
