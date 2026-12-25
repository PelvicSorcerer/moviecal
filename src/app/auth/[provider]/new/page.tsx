import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { readNewAccount } from '../../../../lib/auth/new-social-account';
import { isSocialProvider, PROVIDER_NAMES } from '../../../../lib/auth/providers';
import { Button, ButtonLink, Card, PageHeader } from '../../../ui';

export const metadata: Metadata = {
  title: 'New to moviecal?',
  description: 'Create a moviecal account, or connect the one you have.',
};

/** Asks someone whose Apple or Google account is new to moviecal whether they are too. */
export default async function NewAccountPage({
  params,
}: {
  params: Promise<{ provider: string }>;
}) {
  const { provider } = await params;

  if (!isSocialProvider(provider)) {
    notFound();
  }

  const name = PROVIDER_NAMES[provider];
  const account = readNewAccount(await cookies(), provider);

  if (!account) {
    redirect('/sign-in');
  }

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Is this your first time here?"
        description={`No moviecal account uses this ${name} account yet.`}
      />

      <form action={`/auth/${provider}/create`} method="post" className="mt-6">
        <Button type="submit" variant="primary" fullWidth>
          Create my account
        </Button>
      </form>

      <section className="mt-6 border-t border-line pt-6">
        <h2 className="text-lg font-semibold text-ink">Already have an account?</h2>
        <p className="mt-1 text-sm text-muted">
          Connect {name} to it, so your lists stay in one place.
        </p>
        <ButtonLink
          href={`/sign-in?connect=${provider}&next=${encodeURIComponent(account.nextPath)}`}
          fullWidth
          className="mt-4"
        >
          Connect my existing account
        </ButtonLink>
      </section>
    </Card>
  );
}
