import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { getSignedInRedirect } from '../../lib/auth/session';
import { Alert, Button, Card, PageHeader, TextField } from '../ui';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to access your private movie watchlist and calendar settings.',
};

const errorMessages: Record<string, string> = {
  'auth-unavailable': 'Sign-in isn’t available right now. Please try again in a little while.',
  'invalid-credentials': 'That email and password didn’t match. Check them and try again.',
  'missing-fields': 'Enter both your email address and your password.',
};

function readSearchParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const nextPath = readSearchParam(params.next);
  const signedInRedirect = await getSignedInRedirect(nextPath);

  if (signedInRedirect) {
    redirect(signedInRedirect);
  }

  const errorKey = readSearchParam(params.error);
  const errorMessage = errorKey ? errorMessages[errorKey] : undefined;

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader title="Sign in to moviecal" description="See your watchlists and calendar." />

      {errorMessage ? (
        <Alert tone="error" className="mt-6">
          {errorMessage}
        </Alert>
      ) : null}

      <form action="/auth/sign-in" method="post" className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={nextPath ?? '/watchlist'} />
        <TextField label="Email" type="email" name="email" autoComplete="email" required />
        <TextField label="Password" type="password" name="password" autoComplete="current-password" required />
        <Button type="submit" variant="primary" fullWidth>
          Sign in
        </Button>
      </form>
    </Card>
  );
}
