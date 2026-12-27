import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { requireAuthenticatedPage } from '../../lib/auth/session';
import { isIPhone, OPEN_APP_PATH, OPEN_APP_URL } from '../../lib/open-app';
import { buttonClasses, Card, PageHeader, TextLink } from '../ui';

export const metadata: Metadata = {
  title: 'Your account is ready',
  description: 'Go back to the MovieCal app and sign in.',
  robots: { index: false },
};

/** The app does not share this browser's session, so the person signs in there. */
export default async function OpenAppPage() {
  await requireAuthenticatedPage(OPEN_APP_PATH);

  const onIPhone = isIPhone((await headers()).get('user-agent'));

  return (
    <Card className="mx-auto w-full max-w-md sm:mt-8">
      <PageHeader
        title="Your account is ready"
        description={onIPhone
          ? 'Now sign in to the MovieCal app, the same way you did here.'
          : 'Now open the MovieCal app on your iPhone or iPad and sign in, the same way you did here.'}
      />
      {onIPhone ? (
        <>
          <a href={OPEN_APP_URL} className={buttonClasses({ variant: 'primary', fullWidth: true, className: 'mt-6' })}>
            Open MovieCal
          </a>
          <p className="mt-4 text-sm text-muted">
            If the app is still showing this website, close it with the button at the top of the screen.
            You’ll see the app’s sign-in screen.
          </p>
        </>
      ) : null}
      <p className="mt-6 border-t border-line pt-6 text-sm text-muted">
        You can also <TextLink href="/watchlist">use moviecal on this website</TextLink>.
      </p>
    </Card>
  );
}
