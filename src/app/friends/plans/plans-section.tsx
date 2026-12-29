'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import type { PlanView } from '../../../lib/friends/plan-types';
import { Alert, Button, Card, OpeningIndicator } from '../../ui';
import { describePlan } from './plan-words';
import { usePlanMarks } from './seen-plans';

/** "Plans" on the Friends page: each plan, where it stands, and whether it is news. */
export function PlansSection({ accountId, namesCircles, plans }: {
  accountId: string;
  /** Whether to say which circle each is with, for someone in several. */
  namesCircles: boolean;
  /** Null when they couldn't be read. */
  plans: PlanView[] | null;
}) {
  const router = useRouter();
  const marks = usePlanMarks(accountId, plans);

  if (!plans) {
    return (
      <Alert tone="error" action={<Button onClick={() => router.refresh()}>Try again</Button>}>
        We couldn’t load your plans.
      </Alert>
    );
  }

  if (plans.length === 0) return null;

  return (
    <Card as="section" flush title="Plans">
      <ul className="divide-y divide-line border-t border-line">
        {plans.map((plan) => (
          <li
            key={plan.id}
            className="relative flex min-h-14 items-center justify-between gap-3 px-4 py-3 last:rounded-b-xl hover:bg-subtle sm:px-6"
          >
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <Link
                href={`/friends/plans/${plan.id}`}
                prefetch={false}
                className="font-medium text-ink after:absolute after:inset-0"
              >
                {plan.movie.title}
                <OpeningIndicator label="Opening plan…" />
              </Link>
              <p className="mt-1 text-sm text-muted">
                {marks.has(plan.id) ? (
                  <><strong className="font-semibold text-accent">{marks.get(plan.id)}</strong> · </>
                ) : null}
                {namesCircles ? (
                  <><strong className="font-semibold text-ink">{plan.circle.name}</strong> · </>
                ) : null}
                {describePlan(plan)}
              </p>
            </div>
            <span aria-hidden="true" className="text-lg leading-none text-muted">›</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
