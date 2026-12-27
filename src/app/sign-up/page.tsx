import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { sanitizeNextPath } from '../../lib/auth/cookies';
import { getAuthOptions } from '../../lib/auth/options';
import { getSignedInRedirect } from '../../lib/auth/session';
import type { SignUpError } from '../../lib/auth/sign-up';
import { defaultSignUpEnd } from '../../lib/open-app';
import { ContinueWith } from '../continue-with';
import { Alert, Button, Card, PageHeader, TextField, TextLink } from '../ui';

export const metadata: Metadata = {
  title: 'Create an account',
  description: 'Create a moviecal account to keep movie watchlists and follow release dates.',
  // `next` can hold a secret invite path, so this URL is never sent as a Referer.
  referrer: 'no-referrer',
};

const errorMessages: Record<SignUpError, string> = {
  'invalid-email': 'That email address doesn’t look right. Check it and try again.',
  'too-many-tries': 'There have been too many tries in a short time. Wait a few minutes, then try again.',
  unavailable: 'We couldn’t create your account just now. Please try again in a little while.',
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
  const nextPath = sanitizeNextPath(
    readSearchParam(params.next) ?? defaultSignUpEnd((await headers()).get('user-agent')),
  );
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

      <ContinueWith providers={options.providers} nextPath={nextPath} className="mt-6" />

      {options.emailSignUp ? (
        <form
          action="/auth/sign-up"
          method="post"
          className={`mt-6 flex flex-col gap-4 ${options.providers.length > 0 ? 'border-t border-line pt-6' : ''}`}
        >
          <input type="hidden" name="next" value={nextPath} />
          <TextField
            label="Email"
            type="email"
            name="email"
            autoComplete="email"
            hint="We’ll send a link to this address. Open it to choose a password."
            required
          />
          <Button type="submit" variant="primary" fullWidth>Continue with email</Button>
        </form>
      ) : null}
    </Card>
  );
}
