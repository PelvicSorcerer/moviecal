import Link from 'next/link';

import { Button, ButtonLink, Card, OpeningIndicator } from '../ui';

/** Under a new person's empty watchlist: three ways to start. */
export function WelcomeCard({ listId, listName }: { listId: string; listName: string }) {
  const ways = [
    {
      title: 'Find a movie',
      description: `Add the first one to ${listName}`,
      href: `/search?list=${encodeURIComponent(listId)}`,
    },
    { title: 'Join a friend’s list', description: 'Open the invite link they sent you' },
    {
      title: 'Import a list',
      description: 'Paste titles from Notes or another app',
      href: '/watchlist/import',
    },
  ];

  return (
    <Card
      as="section"
      flush
      title="Welcome to MovieCal"
      description="Keep the movies you want to see in one place, with their release dates."
    >
      <ul className="divide-y divide-line border-t border-line">
        {ways.map(({ title, description, href }) => (
          <li
            key={title}
            className={`relative flex min-h-14 items-center justify-between gap-3 px-4 py-3 sm:px-6 ${href ? 'hover:bg-subtle' : ''}`}
          >
            <div className="min-w-0 [overflow-wrap:anywhere]">
              {href ? (
                <Link href={href} className="font-medium text-accent after:absolute after:inset-0">
                  {title}
                  <OpeningIndicator label="Opening…" />
                </Link>
              ) : (
                <p className="font-medium text-ink">{title}</p>
              )}
              <p className="mt-1 text-sm text-muted">{description}</p>
            </div>
            {href ? (
              <span aria-hidden="true" className="text-lg leading-none text-muted">›</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Offers the calendar once there is a date to see in it. */
export function CalendarTipCard({ onEnd }: { onEnd(): void }) {
  return (
    <Card as="section" className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold text-ink">See these dates in your calendar</h2>
        <p className="mt-1 text-sm text-muted">
          Release dates for every movie on your lists, kept up to date for you.
        </p>
        <ButtonLink href="/settings/calendar" className="mt-4" onClick={onEnd}>
          Set up calendar
        </ButtonLink>
      </div>
      <Button
        variant="quiet"
        aria-label="Close this tip"
        className="-mr-2 -mt-2 w-11 shrink-0 text-xl leading-none"
        onClick={onEnd}
      >
        <span aria-hidden="true">×</span>
      </Button>
    </Card>
  );
}
