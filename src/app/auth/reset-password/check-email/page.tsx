import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { readPendingReset, REQUEST_PATH } from '../../../../lib/auth/password-reset';
import { Alert, Button, ButtonLink, Card, PageHeader, TextLink } from '../../../ui';

export const metadata: Metadata = {
  title: 'Check your email',
  description: 'Open the emailed link to choose a new moviecal password.',
};

const notices = {
  expired: {
    tone: 'error',
    title: 'That link no longer works',
    text: 'It was already used, is too old, or was replaced by a newer one. Send the email again.',
  },
  sent: {
    tone: 'success',
    title: undefined,
    text: 'If there is an account for this address, another email is on its way. Only the newest link works.',
  },
  wait: {
    tone: 'info',
    title: undefined,
    text: 'We can send one email a minute. Wait a moment, then try again.',
  },
} as const;

/**
 * Shown after every reset request. It must read the same whether or not the
 * address has an account, so that nobody can use it to find out.
 */
export default async function ResetCheckEmailPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const pending = readPendingReset(await cookies());

  if (!pending) {
    redirect(REQUEST_PATH);
  }

  const key = (await searchParams)?.notice;
  const notice = typeof key === 'string' && Object.keys(notices).includes(key)
    ? notices[key as keyof typeof notices]
    : null;
  const next = encodeURIComponent(pending.nextPath);

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Check your email"
        description={(
          <>
            If there is a moviecal account for{' '}
            <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{pending.email}</strong>, we’ve
            sent it a link to choose a new password.
          </>
        )}
      />

      {notice ? (
        <Alert tone={notice.tone} title={notice.title} className="mt-6">{notice.text}</Alert>
      ) : null}

      <section className="mt-6 border-t border-line pt-6">
        <h2 className="text-lg font-semibold text-ink">No email yet?</h2>
        <p className="mt-1 text-sm text-muted">
          It can take a few minutes. Look in your spam folder too, then send it again.
        </p>
        <form action="/auth/reset-password/resend" method="post" className="mt-4">
          <Button type="submit" fullWidth>Send it again</Button>
        </form>
        <p className="mt-4 text-sm text-muted">
          We can only send so many emails an hour. If nothing arrives, wait an hour and{' '}
          <TextLink href={`${REQUEST_PATH}?next=${next}`}>start again</TextLink>. Do that now if the address
          above is wrong.
        </p>
      </section>

      <section className="mt-6 border-t border-line pt-6">
        <ButtonLink href={`/sign-in?next=${next}`} fullWidth>Back to sign in</ButtonLink>
      </section>
    </Card>
  );
}
