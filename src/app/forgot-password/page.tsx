import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { sanitizeNextPath } from '../../lib/auth/cookies';
import { isPasswordResetOn, type ResetRequestError } from '../../lib/auth/password-reset';
import { Alert, Button, Card, PageHeader, TextField, TextLink } from '../ui';

export const metadata: Metadata = {
  title: 'Forgot your password',
  description: 'Get a link by email to choose a new moviecal password.',
  // `next` can hold a secret invite path, so this URL is never sent as a Referer.
  referrer: 'no-referrer',
};

const errorMessages: Record<ResetRequestError, string> = {
  'invalid-email': 'That email address doesn’t look right. Check it and try again.',
  'too-many-tries': 'There have been too many tries in a short time. Wait a few minutes, then try again.',
  unavailable: 'We couldn’t send the email just now. Please try again in a little while.',
};

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const read = (name: string) => (typeof params[name] === 'string' ? params[name] : undefined);
  const nextPath = sanitizeNextPath(read('next'));
  const signInHref = `/sign-in?next=${encodeURIComponent(nextPath)}`;

  if (!isPasswordResetOn()) {
    redirect(signInHref);
  }

  const errorKey = read('error');
  const error = errorKey && Object.keys(errorMessages).includes(errorKey)
    ? errorMessages[errorKey as ResetRequestError]
    : null;

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Forgot your password?"
        description="We’ll email you a link to choose a new one. If you joined with Apple or Google, this adds a password to your account."
      />

      {read('notice') === 'expired' ? (
        <Alert tone="error" title="That link no longer works" className="mt-6">
          It was already used, is too old, or was replaced by a newer one. Send yourself a new one.
        </Alert>
      ) : null}
      {error ? <Alert tone="error" className="mt-6">{error}</Alert> : null}

      <form action="/auth/reset-password" method="post" className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={nextPath} />
        <TextField label="Email" type="email" name="email" autoComplete="email" required />
        <Button type="submit" variant="primary" fullWidth>Email me a link</Button>
      </form>

      <p className="mt-6 text-sm text-muted">
        Remembered it? <TextLink href={signInHref}>Sign in</TextLink>
      </p>
    </Card>
  );
}
