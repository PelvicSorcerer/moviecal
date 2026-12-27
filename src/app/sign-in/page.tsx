import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { sanitizeNextPath } from '../../lib/auth/cookies';
import { getAuthOptions } from '../../lib/auth/options';
import { isPasswordResetOn } from '../../lib/auth/password-reset';
import { isSocialProvider, PROVIDER_NAMES, type SocialProvider } from '../../lib/auth/providers';
import type { SignInError } from '../../lib/auth/redirects';
import { getSignedInRedirect } from '../../lib/auth/session';
import { isIosBrowser, readInvitePath } from '../../lib/ios-app';
import { ContinueWith } from '../continue-with';
import { OpenInviteInApp } from '../open-invite-in-app';
import { Alert, Button, Card, PageHeader, PasswordField, TextField, TextLink } from '../ui';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to access your private movie watchlist and calendar settings.',
  // `next` can hold a secret invite path, so this URL is never sent as a Referer.
  referrer: 'no-referrer',
};

function socialMessages<P extends SocialProvider>(provider: P) {
  const name = PROVIDER_NAMES[provider];

  return {
    [`${provider}-connect-failed`]: `We couldn’t connect your ${name} account. Sign in the way you usually do instead.`,
    [`${provider}-failed`]: `Signing in with ${name} didn’t finish. Try again, or sign in another way.`,
    [`${provider}-in-use`]: `That ${name} account already belongs to another moviecal account. Continue with ${name} to open it.`,
    [`${provider}-no-account`]: `No moviecal account uses that ${name} account. Sign in the way you usually do.`,
    [`${provider}-not-connected`]: `Sign in the way you usually do once to connect it. After that, ${name} signs you in to the same account.`,
    [`${provider}-unavailable`]: `Signing in with ${name} isn’t available right now. Sign in another way instead.`,
  } as Record<Extract<SignInError, `${P}-${string}`>, string>;
}

const errorMessages: Record<SignInError, string> = {
  ...socialMessages('apple'),
  ...socialMessages('google'),
  'auth-unavailable': 'Sign-in isn’t available right now. Please try again in a little while.',
  'confirm-link-expired': 'That link was already used or is too old. If you already chose a password, sign in. Otherwise, create your account again to get a new link.',
  'invalid-credentials': 'That email and password didn’t match. Check them and try again.',
  'missing-fields': 'Enter both your email address and your password.',
  'sign-up-unavailable': 'New accounts aren’t open right now. If you already have one, sign in here.',
  'too-many-tries': 'There have been too many tries in a short time. Wait a few minutes, then try again.',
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
  const { providers, signUp } = await getAuthOptions();
  const requested = readSearchParam(params.connect);
  const connecting = isSocialProvider(requested) && providers.includes(requested) ? requested : undefined;
  const connectingName = connecting && PROVIDER_NAMES[connecting];
  const invitePath = isIosBrowser((await headers()).get('user-agent')) ? readInvitePath(nextPath) : null;
  const notConnected = error === 'apple-not-connected' || error === 'google-not-connected';

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title={connecting ? `Connect ${connectingName} to your account` : 'Sign in to moviecal'}
        description={connecting
          ? `Sign in the way you usually do. ${connectingName} may then ask you to confirm once more.`
          : 'See your watchlists and calendar.'}
      />

      {error ? (
        <Alert
          tone={notConnected ? 'info' : 'error'}
          title={notConnected ? `This ${error.startsWith('apple') ? 'Apple' : 'Google'} account isn’t connected yet` : undefined}
          className="mt-6"
        >
          {errorMessages[error]}
        </Alert>
      ) : null}

      {invitePath && !connecting ? <OpenInviteInApp invitePath={invitePath} className="mt-6" /> : null}

      <form action="/auth/sign-in" method="post" className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={nextPath ?? '/watchlist'} />
        {connecting ? <input type="hidden" name="connect" value={connecting} /> : null}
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
          {connecting ? `Sign in and connect ${connectingName}` : 'Sign in'}
        </Button>
      </form>

      <ContinueWith
        providers={providers.filter((provider) => provider !== connecting)}
        nextPath={nextPath ?? '/watchlist'}
        connect={connecting}
        className="mt-6 border-t border-line pt-6"
      />

      {signUp && !connecting ? (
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
