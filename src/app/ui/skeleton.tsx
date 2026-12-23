import { cx } from './cx';

/**
 * A grey placeholder bar for loading states. Size it with utilities, for
 * example className="h-4 w-2/3". Wrap groups in aria-hidden="true".
 */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-line motion-reduce:animate-none', className)} />;
}
