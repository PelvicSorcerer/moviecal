import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { sanitizeNextPath } from '../../lib/auth/cookies';
import { getAuthOptions } from '../../lib/auth/options';
import { isPasswordResetOn } from '../../lib/auth/password-reset';
import type { SignInError } from '../../lib/auth/redirects';
import { getSignedInRedirect } from '../../lib/auth/session';
import { ContinueWithApple } from '../continue-with-apple';
import { Alert, Button, Card, PageHeader, PasswordField, TextField, TextLink } from '../ui';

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
  'confirm-link-expired': 'That link was already used or is too old. If you already chose a password, sign in. Otherwise, create your account again to get a new link.',
  'invalid-credentials': 'That email and password didn’t match. Check them and try again.',
  'missing-fields': 'Enter both your email address and your password.',
  'sign-up-unavailable': 'New accounts aren’t open right now. If you already have one, sign in here.',
};

function readSearchParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isSignInError(value: string | undefined): value is SignInError {
  return value !== undefined && Object.keys(errorMessages).includes(value);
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
  const { apple: appleAvailable, signUp } = await getAuthOptions();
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
        <PasswordField label="Password" name="password" autoComplete="current-password" required />
        {isPasswordResetOn() ? (
          <p className="text-sm">
            <TextLink href={`/forgot-password?next=${encodeURIComponent(sanitizeNextPath(nextPath))}`}>
              Forgot your password?
            </TextLink>
          </p>
        ) : null}
        <Button type="submit" variant="primary" fullWidth>
          {connectingApple ? 'Sign in and connect Apple' : 'Sign in'}
        </Button>
      </form>

      {appleAvailable && !connectingApple ? (
        <ContinueWithApple nextPath={nextPath ?? '/watchlist'} className="mt-6 border-t border-line pt-6" />
      ) : null}

      {signUp && !connectingApple ? (
        <p className="mt-6 text-sm text-muted">
          New to moviecal?{' '}
          <TextLink href={`/sign-up?next=${encodeURIComponent(sanitizeNextPath(nextPath))}`}>
            Create an account
          </TextLink>
        </p>
      ) : null}
    </Card>
  );
}
