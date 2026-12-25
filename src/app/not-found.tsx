import { ButtonLink } from './ui/button';
import { PageHeader } from './ui/page-header';

export const metadata = {
  title: 'Page not found',
};

export default function NotFound() {
  return (
    <section aria-labelledby="not-found-heading" className="flex flex-col gap-6">
      <PageHeader
        titleId="not-found-heading"
        title="Page not found"
        description="We couldn't find that page. The link may be wrong, or the page may have moved."
      />
      <nav aria-label="Find your next page" className="flex flex-wrap gap-3">
        <ButtonLink href="/" variant="primary">Home</ButtonLink>
        <ButtonLink href="/search">Search</ButtonLink>
        <ButtonLink href="/watchlist">Watchlists</ButtonLink>
      </nav>
    </section>
  );
}
