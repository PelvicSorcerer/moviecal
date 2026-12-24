import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { isAppleSignInAvailable } from '../../lib/auth/apple';
import type { SignInError } from '../../lib/auth/redirects';
import { getSignedInRedirect } from '../../lib/auth/session';
import { Alert, Button, Card, PageHeader, TextField } from '../ui';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to access your private movie watchlist and calendar settings.',
};

const errorMessages: Record<SignInError, string> = {
  'apple-connect-failed': 'We couldn’t connect your Apple account. Sign in with your email and password instead.',
  'apple-failed': 'Signing in with Apple didn’t finish. Try again, or use your email and password.',
  'apple-in-use': 'That Apple account already belongs to another moviecal account. Continue with Apple to open it.',
  'apple-not-connected': 'Sign in with your email and password once to connect it. After that, Apple signs you in to the same account.',
  'apple-unavailable': 'Signing in with Apple isn’t available right now. Use your email and password instead.',
  'auth-unavailable': 'Sign-in isn’t available right now. Please try again in a little while.',
  'invalid-credentials': 'That email and password didn’t match. Check them and try again.',
  'missing-fields': 'Enter both your email address and your password.',
};

function readSearchParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isSignInError(value: string | undefined): value is SignInError {
  return value !== undefined && Object.keys(errorMessages).includes(value);
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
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
  const error = isSignInError(errorKey) ? errorKey : undefined;
  const appleAvailable = await isAppleSignInAvailable();
  const connectingApple = appleAvailable && readSearchParam(params.connect) === 'apple';

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title={connectingApple ? 'Connect Apple to your account' : 'Sign in to moviecal'}
        description={connectingApple
          ? 'Sign in with your email and password. Apple will then ask you to confirm once more.'
          : 'See your watchlists and calendar.'}
      />

      {error ? (
        <Alert
          tone={error === 'apple-not-connected' ? 'info' : 'error'}
          title={error === 'apple-not-connected' ? 'This Apple account isn’t connected yet' : undefined}
          className="mt-6"
        >
          {errorMessages[error]}
        </Alert>
      ) : null}

      <form action="/auth/sign-in" method="post" className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={nextPath ?? '/watchlist'} />
        {connectingApple ? <input type="hidden" name="connect" value="apple" /> : null}
        <TextField label="Email" type="email" name="email" autoComplete="email" required />
        <TextField label="Password" type="password" name="password" autoComplete="current-password" required />
        <Button type="submit" variant="primary" fullWidth>
          {connectingApple ? 'Sign in and connect Apple' : 'Sign in'}
        </Button>
      </form>

      {appleAvailable && !connectingApple ? (
        <form action="/auth/apple" method="post" className="mt-6 border-t border-line pt-6">
          <input type="hidden" name="next" value={nextPath ?? '/watchlist'} />
          <Button type="submit" fullWidth>
            <AppleLogo />
            Continue with Apple
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
