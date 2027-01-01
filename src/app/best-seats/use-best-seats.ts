'use client';

import { useCallback, useEffect, useState } from 'react';

import {
  withoutSeatNote, withSeatNote, type SeatNote, type TheaterSeatNotes,
} from '../../lib/seat-notes';

const PATH = '/api/seat-notes';
const REQUEST_TIMEOUT_MS = 10_000;

/** What the form holds. The server tidies it, and has the limits. */
export type SeatNoteDraft = Record<'auditorium' | 'bestRow' | 'layout' | 'rows', string>;
export type SeatTheater = Pick<TheaterSeatNotes, 'id' | 'name'>;

/** An error whose message is written for the person. */
class SeatNoteMessage extends Error {
  /** `isStale`: the notes here are older than the saved ones, such as after a change in the app. */
  constructor(message: string, readonly isStale = false) {
    super(message);
  }
}

async function request<Answer>(method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(path, {
    ...(body === undefined ? {} : {
      body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    }),
    cache: 'no-store',
    method,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.ok) return (response.status === 204 ? null : await response.json()) as Answer;
  if (response.status === 401) throw new SeatNoteMessage('Your session expired. Sign in again to continue.');

  const answer = [400, 404, 409].includes(response.status)
    ? await response.json().catch(() => null) as { error?: unknown } | null
    : null;

  throw typeof answer?.error === 'string'
    ? new SeatNoteMessage(answer.error, response.status !== 400) : new Error('The request failed.');
}

const textOf = (error: unknown, otherwise: string) => (
  error instanceof SeatNoteMessage ? error.message : otherwise
);

interface State {
  error: string | null;
  /** Nothing is added before, because it could be there already. */
  isLoaded: boolean;
  isLoading: boolean;
  theaters: TheaterSeatNotes[];
}

/** One page can show the notes in two places. A change in one shows in the other. */
const shown = new Set<(change: (state: State) => State) => void>();
/** Goes up with each change, so that an older answer can't undo one. */
let changes = 0;

function change(apply: (theaters: TheaterSeatNotes[]) => TheaterSeatNotes[]) {
  changes += 1;
  shown.forEach((update) => update((state) => ({ ...state, theaters: apply(state.theaters) })));
}

/** The person's own best seats, read once this is on screen. */
export function useBestSeats() {
  const [state, setState] = useState<State>({ error: null, isLoaded: false, isLoading: true, theaters: [] });

  const load = useCallback(async () => {
    setState((current) => ({ ...current, isLoading: true }));

    try {
      for (let isCurrent = false; !isCurrent;) {
        const before = changes;
        const { theaters } = await request<{ theaters: TheaterSeatNotes[] }>('GET', PATH);
        if (!Array.isArray(theaters)) throw new Error('The answer has no best seats.');
        isCurrent = before === changes;
        if (isCurrent) setState({ error: null, isLoaded: true, isLoading: false, theaters });
      }
    } catch (error) {
      setState((current) => ({
        ...current,
        error: textOf(error, current.isLoaded
          ? 'We couldn’t check your best seats for changes.' : 'We couldn’t load your best seats.'),
        isLoading: false,
      }));
    }
  }, []);

  useEffect(() => {
    shown.add(setState);
    void load();

    return () => {
      shown.delete(setState);
    };
  }, [load]);

  /** Returns what went wrong. */
  async function attempt(send: () => Promise<void>, otherwise: string): Promise<string | null> {
    try {
      await send();
      return null;
    } catch (error) {
      if (error instanceof SeatNoteMessage && error.isStale) await load();
      return textOf(error, otherwise);
    }
  }

  return {
    ...state,
    load,
    remove: (note: SeatNote) => attempt(async () => {
      await request('DELETE', `${PATH}/${encodeURIComponent(note.id)}`);
      change((theaters) => withoutSeatNote(theaters, note.id));
    }, 'We couldn’t delete these best seats. Try again.'),
    /** Adds a note, or replaces the one given. */
    save: (draft: SeatNoteDraft, theater: SeatTheater, replaced?: SeatNote) => attempt(async () => {
      const { note } = replaced
        ? await request<{ note: SeatNote }>('PUT', `${PATH}/${encodeURIComponent(replaced.id)}`, draft)
        : await request<{ note: SeatNote }>('POST', PATH, {
          ...draft, theaterId: theater.id, theaterName: theater.name,
        });
      change((theaters) => withSeatNote(theaters, theater, note));
    }, 'We couldn’t save your best seats. Try again.'),
  };
}

export type BestSeats = ReturnType<typeof useBestSeats>;
