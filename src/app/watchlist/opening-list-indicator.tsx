'use client';

import { useLinkStatus } from 'next/link';

/**
 * Tints the tapped row until its page opens. It must sit inside the row's Link.
 * The list page has no loading.tsx, which would turn its 404 into a 200.
 */
export function OpeningListIndicator() {
  const { pending } = useLinkStatus();

  return (
    <span role="status">
      {pending ? (
        <>
          <span className="sr-only">Opening list…</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 animate-pulse bg-accent/10 motion-reduce:animate-none"
          />
        </>
      ) : null}
    </span>
  );
}
