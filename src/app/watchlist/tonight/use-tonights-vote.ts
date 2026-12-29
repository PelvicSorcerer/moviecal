'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

import { TonightsVote } from './tonights-vote';

/** One for each list and account since the page was loaded, shared by the list's page and the vote's. */
const votes = new Map<string, TonightsVote>();

function findVote(accountId: string, listId: string): TonightsVote {
  const key = `moviecal-tonight:${accountId}:${listId}`;
  const vote = votes.get(key) ?? new TonightsVote(listId, key);

  // The server renders for everyone, so it keeps none.
  if (typeof window !== 'undefined') votes.set(key, vote);

  return vote;
}

/** Tonight's vote on a list as last read, for a place beside one that uses `useTonightsVote`. */
export function useReadTonightsVote(accountId: string, listId: string): TonightsVote {
  const [tonight] = useState(() => findVote(accountId, listId));
  useSyncExternalStore(tonight.subscribe, tonight.getVersion, tonight.getVersion);

  return tonight;
}

/** Tonight's vote on a list. Read again each time the page is opened or comes back into sight. */
export function useTonightsVote(accountId: string, listId: string): TonightsVote {
  const tonight = useReadTonightsVote(accountId, listId);

  useEffect(() => {
    const load = () => { if (!document.hidden) void tonight.load(); };
    load();
    document.addEventListener('visibilitychange', load);

    return () => document.removeEventListener('visibilitychange', load);
  }, [tonight]);

  return tonight;
}

/** While others can change what is on screen, reads it again this long after the last time. */
const FOLLOW_MS: Partial<Record<TonightsVote['step']['kind'], number>> = {
  'not-asked': 10_000, result: 10_000, waiting: 5_000,
};

export function useFollowing(tonight: TonightsVote) {
  const pause = tonight.onePhone ? undefined : FOLLOW_MS[tonight.step.kind];

  useEffect(() => {
    if (!pause) return;

    let timer: ReturnType<typeof setTimeout>;
    let isOver = false;
    const plan = () => {
      timer = setTimeout(async () => {
        if (!document.hidden) await tonight.read();
        if (!isOver) plan();
      }, pause);
    };
    plan();

    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [pause, tonight]);
}
