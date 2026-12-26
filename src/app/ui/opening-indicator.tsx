'use client';

import { useLinkStatus } from 'next/link';

/**
 * Tints the tapped row until its page opens. It must sit inside the row's Link,
 * in a row that is positioned. Use it for a page that has no loading.tsx, which
 * would turn the page's 404 into a 200.
 */
export function OpeningIndicator({ label }: { label: string }) {
  const { pending } = useLinkStatus();

  return (
    <span role="status">
      {pending ? (
        <>
          <span className="sr-only">{label}</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 animate-pulse bg-accent/10 motion-reduce:animate-none"
          />
        </>
      ) : null}
    </span>
  );
}
