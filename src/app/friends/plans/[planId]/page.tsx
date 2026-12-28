import type { Metadata } from 'next';

import { requireFriendsPageActor } from '../../../../lib/api/friends-web';
import { FriendsError } from '../../../../lib/friends';
import { getPlan } from '../../../../lib/friends/plans';
import { areShowtimesConfigured } from '../../../../lib/showtimes/sources';
import { PlanPageClient } from '../plan-page-client';

export const metadata: Metadata = {
  title: 'Movie plan',
  description: 'The times for a movie with friends, and who is going.',
};

export default async function PlanPage({ params, searchParams }: {
  params: Promise<{ planId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ planId }, { notice }] = await Promise.all([params, searchParams]);
  const actor = await requireFriendsPageActor(`/friends/plans/${encodeURIComponent(planId)}`);
  // The same for a plan that never was, was cancelled, or isn't the visitor's to see.
  const plan = await getPlan({ ...actor, planId }).catch((error: unknown) => {
    if (error instanceof FriendsError && error.code === 'plan_not_found') return null;

    throw error;
  });

  return (
    <PlanPageClient
      key={planId}
      accountId={actor.userId}
      initialPlan={plan}
      showtimesEnabled={areShowtimesConfigured()}
      wasJustStarted={notice === 'asked'}
    />
  );
}
