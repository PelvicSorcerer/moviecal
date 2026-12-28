import '../styles/globals.css';
import type { Metadata } from 'next';
import Link from 'next/link';

import { getOptionalUser } from '../lib/auth/session';
import { PUBLIC_SITE_ORIGIN } from '../lib/request-origin';
import SiteNavigation, { AccountLink } from './site-navigation';
import SiteFooter from './site-footer';
import { buttonClasses } from './ui/button';

const description = 'Keep movie watchlists, share them with friends, and get release dates in your calendar.';

// Page titles come from each route's metadata and are suffixed by this template.
export const metadata: Metadata = {
  metadataBase: new URL(PUBLIC_SITE_ORIGIN),
  title: {
    default: 'moviecal',
    template: '%s | moviecal',
  },
  description,
  // What other apps show for a shared link, with the picture in opengraph-image.png.
  // One preview for every page: most links lead someone signed out to the sign-in page.
  openGraph: {
    title: 'moviecal: movies to see, with friends',
    description,
    siteName: 'moviecal',
    type: 'website',
  },
  twitter: { card: 'summary_large_image' },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getOptionalUser();

  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <header className="border-b border-line bg-surface">
          {/*
            Up to 768px the wordmark and the sign in or out control share the
            first row and the page links wrap to a full-width second row.
          */}
          <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 px-4 py-2 sm:px-6 md:flex-nowrap md:gap-x-6">
            <Link
              href="/"
              className="-ml-2 inline-flex min-h-11 items-center rounded-lg px-2 text-lg font-semibold tracking-tight text-ink"
            >
              moviecal
            </Link>
            <SiteNavigation />
            <div className="order-2 ml-auto flex min-w-0 items-center gap-1 md:order-3">
              {user ? (
                <>
                  <span className="mr-1 hidden max-w-56 truncate text-sm text-muted md:inline">{user.email}</span>
                  <AccountLink />
                  <form action="/auth/sign-out" method="post">
                    <button type="submit" className={buttonClasses({ variant: 'quiet', className: '-mr-2 px-3' })}>
                      Sign out
                    </button>
                  </form>
                </>
              ) : (
                <Link href="/sign-in" className={buttonClasses({ variant: 'quiet', className: '-mr-2 px-3' })}>
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
