import { getAuthOptions } from '../lib/auth/options';
import { getOptionalUser } from '../lib/auth/session';
import { ButtonLink, Card, PageHeader } from './ui';

const features = [
  {
    title: 'Private watchlists',
    description: 'Save the movies you want to see in a watchlist only you can see.',
  },
  {
    title: 'Shared watchlists',
    description: 'Invite friends to a shared list and choose what to watch together.',
  },
  {
    title: 'Release calendar',
    description:
      'Add your private calendar link to Apple Calendar or another calendar app. Release dates stay up to date as they change.',
  },
];

const destinations = [
  {
    title: 'Find a movie',
    description: 'Look up a title and save it to one of your lists.',
    href: '/search',
    label: 'Search movies',
    variant: 'primary',
  },
  {
    title: 'Your watchlists',
    description: 'See what you have saved and what is shared with you.',
    href: '/watchlist',
    label: 'View watchlists',
    variant: 'secondary',
  },
  {
    title: 'Your friends',
    description: 'Start a circle for the people you see movies with.',
    href: '/friends',
    label: 'View friends',
    variant: 'secondary',
  },
  {
    title: 'Your calendar',
    description: 'Get release dates in the calendar app you already use.',
    href: '/settings/calendar',
    label: 'Calendar settings',
    variant: 'secondary',
  },
] as const;

export default async function Home() {
  const user = await getOptionalUser();

  if (user) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Welcome back" description="What would you like to do?" />
        <div className="grid gap-4 md:grid-cols-2">
          {destinations.map(({ title, description, href, label, variant }) => (
            <Card key={href} as="section" className="flex flex-col items-start gap-4">
              <div className="flex-1">
                <h2 className="text-lg font-semibold text-ink">{title}</h2>
                <p className="mt-1 text-sm text-muted">{description}</p>
              </div>
              <ButtonLink href={href} variant={variant} fullWidth className="md:w-auto">
                {label}
              </ButtonLink>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  const { signUp } = await getAuthOptions();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-6 py-4 sm:py-10">
        <PageHeader
          className="[&_h1]:text-balance"
          title="Your next movie night starts here"
          description="Keep a watchlist, plan with friends, and see movie release dates in your calendar."
        />
        <div className="flex flex-col gap-3 sm:flex-row">
          {signUp ? (
            <>
              <ButtonLink href="/sign-up?next=%2Fwatchlist" variant="primary">Create an account</ButtonLink>
              <ButtonLink href="/sign-in">Sign in</ButtonLink>
            </>
          ) : (
            <ButtonLink href="/sign-in" variant="primary">Sign in to get started</ButtonLink>
          )}
          <ButtonLink href="/search">Search movies</ButtonLink>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {features.map(({ title, description }) => (
          <Card key={title} as="section" title={title} description={description} />
        ))}
      </div>
    </div>
  );
}
