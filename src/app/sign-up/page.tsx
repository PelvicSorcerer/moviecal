import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { sanitizeNextPath } from '../../lib/auth/cookies';
import { getAuthOptions } from '../../lib/auth/options';
import { getSignedInRedirect } from '../../lib/auth/session';
import { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, type SignUpError } from '../../lib/auth/sign-up';
import { ContinueWithApple } from '../continue-with-apple';
import { Alert, Button, Card, PageHeader, TextField, TextLink } from '../ui';

export const metadata: Metadata = {
  title: 'Create an account',
  description: 'Create a moviecal account to keep movie watchlists and follow release dates.',
};

const errorMessages: Record<SignUpError, string> = {
  'invalid-email': 'That email address doesn’t look right. Check it and try again.',
  'leaked-password': 'That password has appeared in a data leak on another site. Choose a different one.',
  'missing-fields': 'Enter both an email address and a password.',
  'too-many-tries': 'There have been too many tries in a short time. Wait a few minutes, then try again.',
  unavailable: 'We couldn’t create your account just now. Please try again in a little while.',
  'weak-password': `That password is too easy to guess, or too long. Use ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_BYTES} characters, and mix letters, numbers and symbols.`,
};

function readSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isSignUpError(value: string | undefined): value is SignUpError {
  return value !== undefined && Object.keys(errorMessages).includes(value);
}

export default async function SignUpPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const nextPath = sanitizeNextPath(readSearchParam(params.next));
  const signedInRedirect = await getSignedInRedirect(nextPath);

  if (signedInRedirect) {
    redirect(signedInRedirect);
  }

  const options = await getAuthOptions();
  const signInHref = `/sign-in?next=${encodeURIComponent(nextPath)}`;

  if (!options.signUp) {
    redirect(`${signInHref}&error=sign-up-unavailable`);
  }

  const errorKey = readSearchParam(params.error);
  const error = isSignUpError(errorKey) ? errorKey : undefined;

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Create your account"
        description={(
          <>
            Already have an account? <TextLink href={signInHref}>Sign in</TextLink>
          </>
        )}
      />

      {error ? <Alert tone="error" className="mt-6">{errorMessages[error]}</Alert> : null}

      {options.apple ? <ContinueWithApple nextPath={nextPath} className="mt-6" /> : null}

      {options.emailSignUp ? (
        <form
          action="/auth/sign-up"
          method="post"
          className={`mt-6 flex flex-col gap-4 ${options.apple ? 'border-t border-line pt-6' : ''}`}
        >
          <input type="hidden" name="next" value={nextPath} />
          <TextField
            label="Email"
            type="email"
            name="email"
            autoComplete="email"
            hint="We’ll send a link to this address to confirm it’s yours."
            required
          />
          <TextField
            label="Password"
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_BYTES}
            hint={`At least ${MIN_PASSWORD_LENGTH} characters. Use one you don’t use anywhere else.`}
            required
          />
          <Button type="submit" variant="primary" fullWidth>Create account</Button>
        </form>
      ) : null}
    </Card>
  );
}
