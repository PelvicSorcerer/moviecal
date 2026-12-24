import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { getAuthOptions } from '../../../../lib/auth/options';
import { isPasswordResetOn } from '../../../../lib/auth/password-reset';
import { getSignedInRedirect } from '../../../../lib/auth/session';
import { readPendingSignUp } from '../../../../lib/auth/sign-up';
import { ContinueWithApple } from '../../../continue-with-apple';
import { Alert, Button, ButtonLink, Card, PageHeader, TextLink } from '../../../ui';

export const metadata: Metadata = {
  title: 'Check your email',
  description: 'Confirm your email address to finish creating your moviecal account.',
};

const notices = {
  expired: {
    tone: 'error',
    title: 'That link no longer works',
    text: 'It was already used, is too old, or was replaced by a newer one. If you already chose a password, sign in. Otherwise, send the email again.',
  },
  sent: {
    tone: 'success',
    title: undefined,
    text: 'If the address is new to moviecal, another email is on its way. Only the newest link works.',
  },
  wait: {
    tone: 'info',
    title: undefined,
    text: 'We can send one email a minute. Wait a moment, then try again.',
  },
} as const;

/**
 * Shown after every sign-up. It must read the same whether or not the address
 * already has an account, so that nobody can use it to find out.
 */
export default async function CheckEmailPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const pending = readPendingSignUp(await cookies());

  if (!pending) {
    redirect('/sign-up');
  }

  const signedInRedirect = await getSignedInRedirect(pending.nextPath);

  if (signedInRedirect) {
    redirect(signedInRedirect);
  }

  const key = (await searchParams)?.notice;
  const notice = typeof key === 'string' && Object.keys(notices).includes(key)
    ? notices[key as keyof typeof notices]
    : null;
  const { apple } = await getAuthOptions();
  const next = encodeURIComponent(pending.nextPath);

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Check your email"
        description={(
          <>
            If <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{pending.email}</strong> is new to
            moviecal, we’ve sent it a link. Open it to choose a password and finish.
          </>
        )}
      />

      {notice ? (
        <Alert tone={notice.tone} title={notice.title} className="mt-6">{notice.text}</Alert>
      ) : null}

      <section className="mt-6 border-t border-line pt-6">
        <h2 className="text-lg font-semibold text-ink">Already have an account?</h2>
        <p className="mt-1 text-sm text-muted">
          Then we haven’t sent anything, and your account hasn’t changed.
        </p>
        <ButtonLink href={`/sign-in?next=${next}`} fullWidth className="mt-4">Sign in</ButtonLink>
        {apple ? <ContinueWithApple nextPath={pending.nextPath} className="mt-3" /> : null}
        {isPasswordResetOn() ? (
          <p className="mt-4 text-sm text-muted">
            <TextLink href={`/forgot-password?next=${next}`}>Forgot your password?</TextLink>
          </p>
        ) : null}
      </section>

      <section className="mt-6 border-t border-line pt-6">
        <h2 className="text-lg font-semibold text-ink">No email yet?</h2>
        <p className="mt-1 text-sm text-muted">
          It can take a few minutes. Look in your spam folder too, then send it again.
        </p>
        <form action="/auth/sign-up/resend" method="post" className="mt-4">
          <Button type="submit" fullWidth>Send it again</Button>
        </form>
        <p className="mt-4 text-sm text-muted">
          We can only send so many emails an hour. If nothing arrives, wait an hour and{' '}
          <TextLink href={`/sign-up?next=${next}`}>start again</TextLink>. Do that now if the address
          above is wrong.
        </p>
      </section>
    </Card>
  );
}
