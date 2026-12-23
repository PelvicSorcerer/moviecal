import Link from 'next/link';
import type { ComponentProps } from 'react';

import { cx } from './cx';

/** An inline text link in the accent color. */
export function TextLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cx(
        'rounded font-medium text-accent underline underline-offset-4 hover:text-accent-hover',
        className,
      )}
      {...props}
    />
  );
}
