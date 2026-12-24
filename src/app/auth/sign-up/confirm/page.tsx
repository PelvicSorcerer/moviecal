import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import {
  CHECK_EMAIL_PATH,
  MAX_PASSWORD_BYTES,
  MIN_PASSWORD_LENGTH,
  readConfirmedSignUp,
  readPendingSignUp,
  type PasswordError,
} from '../../../../lib/auth/sign-up';
import { Alert, Button, Card, PageHeader, TextField } from '../../../ui';

export const metadata: Metadata = {
  title: 'Choose a password',
  description: 'Choose a password to finish creating your moviecal account.',
  // The address of this page holds a one-time token.
  referrer: 'no-referrer',
};

const errorMessages: Record<PasswordError, string> = {
  'leaked-password': 'That password has appeared in a data leak on another site. Choose a different one.',
  unavailable: 'We couldn’t finish creating your account just now. Please try again in a little while.',
  'weak-password': `That password is too easy to guess, or too long. Use ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_BYTES} characters, and mix letters, numbers and symbols.`,
};

/**
 * Where the emailed link leads. Opening it uses nothing up, because some mail
 * apps open every link to check it. Only sending the form does.
 */
export default async function ConfirmPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const read = (name: string) => (typeof params[name] === 'string' ? params[name] : undefined);
  const nextPath = sanitizeNextPath(read('next'));
  const tokenHash = read('token_hash');
  const cookieStore = await cookies();

  // The link was already used, or is too old.
  if (!tokenHash && !readConfirmedSignUp(cookieStore)) {
    redirect(readPendingSignUp(cookieStore)
      ? `${CHECK_EMAIL_PATH}?notice=expired`
      : `/sign-in?error=confirm-link-expired&next=${encodeURIComponent(nextPath)}`);
  }

  const errorKey = read('error');
  const error = errorKey && Object.keys(errorMessages).includes(errorKey)
    ? errorMessages[errorKey as PasswordError]
    : null;

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader title="Choose a password" description="This is the last step to create your account." />

      {error ? <Alert tone="error" className="mt-6">{error}</Alert> : null}

      <form action="/auth/sign-up/finish" method="post" className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={nextPath} />
        {tokenHash ? <input type="hidden" name="token_hash" value={tokenHash} /> : null}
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
        <Button type="submit" variant="primary" fullWidth>Create my account</Button>
      </form>
    </Card>
  );
}
