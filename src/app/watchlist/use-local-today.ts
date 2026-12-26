'use client';

import { useSyncExternalStore } from 'react';

import { toLocalDate } from '../../lib/local-date';

const subscribe = () => () => {};

/** The day a moment falls on for the viewer. Like `useLocalToday`, UTC at first. */
export function useLocalDay(timestamp: string | null): string | null {
  return useSyncExternalStore(
    subscribe,
    () => timestamp && toLocalDate(new Date(timestamp)),
    () => timestamp && new Date(timestamp).toISOString().slice(0, 10),
  );
}

/**
 * Today as the viewer's device has it. The server does not know their time
 * zone, so it renders the UTC date and the browser corrects it after loading.
 */
export function useLocalToday(): string {
  return useSyncExternalStore(
    subscribe,
    () => toLocalDate(new Date()),
    () => new Date().toISOString().slice(0, 10),
  );
}
