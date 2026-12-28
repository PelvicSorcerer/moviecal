'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import type { PlanView } from '../../../lib/friends/plan-types';

/**
 * What each plan looked like when the person last opened it in this browser, as
 * the app keeps it on the phone (PlanLooks.swift): only a fingerprint for each
 * plan, so no names, movies or answers.
 */
export type PlanMark = 'New' | 'Updated';
type SeenPlans = Record<string, string>;

const STORAGE_KEY_PREFIX = 'moviecal:plans-seen:';

/** What friends did and which time is picked. The person's own answer is no news. */
export function fingerprintPlan({ people, pickedTimeId, times }: PlanView): string {
  const you = people.find(({ isYou }) => isYou)?.id;
  const text = JSON.stringify([
    people.filter(({ isYou }) => !isYou).map(({ answer, going, id }) => [id, answer, going]).sort(),
    times.map(({ id, markedBy }) => [id, ...markedBy.filter((each) => each !== you).sort()]).sort(),
    pickedTimeId,
  ]);
  // FNV-1a. It only has to change when the plan does.
  let hash = 0x811c9dc5;

  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }

  return (hash >>> 0).toString(36);
}

/** What is kept, as text. Null when storage is turned off in the browser. */
function readKept(accountId: string): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY_PREFIX + accountId) ?? '{}';
  } catch {
    return null;
  }
}

function parseSeen(kept: string | null): SeenPlans {
  try {
    return { ...JSON.parse(kept ?? '{}') as SeenPlans };
  } catch {
    return {};
  }
}

function save(accountId: string, seen: SeenPlans) {
  try {
    window.localStorage.setItem(STORAGE_KEY_PREFIX + accountId, JSON.stringify(seen));
  } catch {
    // Then no plan gets a mark either.
  }
}

/** The person has this plan in front of them. */
export function markPlanSeen(accountId: string, plan: PlanView) {
  const seen = parseSeen(readKept(accountId));
  const fingerprint = fingerprintPlan(plan);

  if (seen[plan.id] !== fingerprint) save(accountId, { ...seen, [plan.id]: fingerprint });
}

/** For a deleted account. */
export function forgetSeenPlans(accountId: string) {
  window.localStorage.removeItem(STORAGE_KEY_PREFIX + accountId);
}

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

/**
 * The mark for each plan, by its id. There are none until the page has loaded,
 * because only the browser knows. Plans that are gone are forgotten.
 */
export function usePlanMarks(accountId: string, plans: PlanView[] | null): Map<string, PlanMark> {
  const kept = useSyncExternalStore(subscribe, () => readKept(accountId), () => null);

  useEffect(() => {
    if (!plans) return;

    const seen = Object.entries(parseSeen(readKept(accountId)));
    const current = seen.filter(([id]) => plans.some((plan) => plan.id === id));

    if (current.length < seen.length) save(accountId, Object.fromEntries(current));
  }, [accountId, plans]);

  return useMemo(() => {
    const seen = parseSeen(kept);

    return new Map(kept === null ? [] : (plans ?? []).flatMap((plan): Array<[string, PlanMark]> => {
      if (!(plan.id in seen)) return [[plan.id, 'New']];

      return seen[plan.id] === fingerprintPlan(plan) ? [] : [[plan.id, 'Updated']];
    }));
  }, [kept, plans]);
}
