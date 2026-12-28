'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const navigationLinks = [
  { href: '/search', label: 'Search' },
  { href: '/watchlist', label: 'Watchlists' },
  { href: '/friends', label: 'Friends' },
  { href: '/settings/calendar', label: 'Calendar' },
];

const linkClasses =
  'inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-muted min-[360px]:px-3 hover:bg-subtle hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-hover';

/** Sits beside Sign out, to keep the main links to what people use most. */
export function AccountLink() {
  return (
    <Link
      href="/settings/account"
      aria-current={usePathname() === '/settings/account' ? 'page' : undefined}
      className={linkClasses}
    >
      Account
    </Link>
  );
}

export default function SiteNavigation() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Main navigation"
      className="order-3 -mx-2 flex w-full items-center gap-1 sm:order-2 sm:mx-0 sm:w-auto"
    >
      {navigationLinks.map(({ href, label }) => {
        const isCurrent = pathname === href || pathname.startsWith(`${href}/`);

        return (
          <Link
            key={href}
            href={href}
            aria-current={isCurrent ? 'page' : undefined}
            className={linkClasses}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
