import { useEffect, useRef } from 'react';

import type { ChangeableOrder } from '../../lib/watchlist';
import { Button } from '../ui';

/**
 * Asked before a new order is started on a shared list, so that nobody changes
 * everyone's order by mistake. Goes where the sort and filter were.
 */
export function OrderQuestion({
  onCancel,
  onChoose,
  onlyOwnerCanChangeOrder,
}: {
  onCancel(): void;
  onChoose(order: ChangeableOrder): void;
  /** Then the person asked is the owner, since nobody else has this choice to make. */
  onlyOwnerCanChangeOrder: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const answers: Array<{ detail: string; order: ChangeableOrder; title: string }> = [
    {
      detail: `You all see it, and ${onlyOwnerCanChangeOrder ? 'only you' : 'anyone'} can change it.`,
      order: 'list',
      title: 'Everyone on the list',
    },
    { detail: 'Only you see it. It counts toward everyone’s order.', order: 'own', title: 'Just me' },
  ];

  // The sort menu that opened this is gone, so the focus comes here.
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  return (
    <div className="flex flex-col gap-4 border-t border-line p-4 sm:px-6">
      <h3 ref={headingRef} tabIndex={-1} className="font-semibold text-ink">Who is this order for?</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {answers.map(({ detail, order, title }) => (
          <Button
            key={order}
            className="flex-col items-start! gap-1! p-4! text-left!"
            onClick={() => onChoose(order)}
          >
            <span className="font-semibold">{title}</span>
            {' '}
            <span className="font-normal text-muted">{detail}</span>
          </Button>
        ))}
      </div>
      <Button variant="quiet" className="-ml-4 self-start" onClick={onCancel}>Cancel</Button>
    </div>
  );
}
