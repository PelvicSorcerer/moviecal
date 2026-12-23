'use client';

import { Button, ButtonLink } from './ui/button';
import { PageHeader } from './ui/page-header';

type ErrorPageProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

export default function ErrorPage({ reset }: ErrorPageProps) {
  return (
    <section aria-labelledby="error-heading" className="flex flex-col gap-6">
      <PageHeader
        titleId="error-heading"
        title="Something went wrong"
        description="That didn't work, and it's not your fault. Try again, or go back to the home page."
      />
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={reset}>Try again</Button>
        <ButtonLink href="/">Home</ButtonLink>
      </div>
    </section>
  );
}
