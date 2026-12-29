'use client';

import { useState } from 'react';

import type { NewPlanTime } from '../../../lib/friends/plan-types';
import { toLocalDate } from '../../../lib/local-date';
import { addDays } from '../../../lib/showtimes/dates';
import { mayHaveShowtimes } from '../../../lib/showtimes/theater-status';
import type { WatchlistMovie } from '../../../lib/watchlist';
import type { PlanTime } from './plan-words';

// The times someone chooses to ask about, before they are sent, as in the app
// (PlanDraft.swift).

/** A showing, or a time that was typed in. */
export type DraftTime = Omit<NewPlanTime, 'timeZone'>;
export type PlannableMovie =
  Pick<WatchlistMovie, 'releaseDate' | 'title' | 'tmdbId'> & Parameters<typeof mayHaveShowtimes>[0];

const DAYS_SHOWN = 14;
const MOST_TIMES = 50;
const THEATER_NAME_LIMIT = 120;
export const TOO_MANY_TIMES = `A plan can have ${MOST_TIMES} times at most.`;
export const TIME_STARTED =
  'A time you chose has already started. Check the times that are left, then try again.';

export const readTimeZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What this device's clock says, the way a plan's times are written. */
export function readClock(now = new Date()): string {
  const [hours, minutes] = [now.getHours(), now.getMinutes()]
    .map((part) => String(part).padStart(2, '0'));

  return `${toLocalDate(now)}T${hours}:${minutes}`;
}

export const hasStarted = ({ startsAt }: { startsAt: string }) => startsAt <= readClock();

/** What makes two times the same one, as on the server. */
export const keyOf = ({ format, startsAt, theaterName }: Pick<DraftTime, 'format' | 'startsAt' | 'theaterName'>) =>
  [startsAt, theaterName, format ?? ''].join('|').toLowerCase();
export const isOffered = (offered: PlanTime[], time: DraftTime) =>
  offered.some((each) => keyOf(each) === keyOf(time));

/** The day a time was chosen under. */
export const dayOf = ({ showing, startsAt }: DraftTime) => showing?.date ?? startsAt.slice(0, 10);

/** The days worth asking about, from today or from when the movie comes out. */
export function listDays({ releaseDate }: Pick<PlannableMovie, 'releaseDate'>, today: string): string[] {
  const first = releaseDate && releaseDate > today ? releaseDate : today;

  return Array.from({ length: DAYS_SHOWN }, (_, index) => addDays(first, index));
}

/** Seven in the evening on that day, or on the next one. */
export function suggestTime(day: string): { date: string; hour: string } {
  const hour = '19:00';

  return { date: hasStarted({ startsAt: `${day}T${hour}` }) ? addDays(day, 1) : day, hour };
}

/** Why there are no showtimes to choose from, when nothing is looked up. Null when there may be. */
export function describeNoShowtimes(
  movie: PlannableMovie, today: string, showtimesEnabled: boolean,
): string | null {
  const { releaseDate, showtimesDates } = movie;
  const typeOne = 'Type in a time to ask about.';

  if (mayHaveShowtimes(movie, today)) {
    return showtimesEnabled ? null : `Showtimes aren’t available right now. ${typeOne}`;
  }

  // A movie with a date but no days for showtimes is only coming out at home.
  const isAhead = showtimesDates
    ? showtimesDates.from > today || (releaseDate ?? '') > today : !releaseDate;

  return isAhead
    ? `Showtimes aren’t out yet. ${typeOne}`
    : `This movie doesn’t seem to be in theaters. ${typeOne}`;
}

/** The time as typed, which is the theater's own clock and is never converted, or why it can't be used. */
export function readTypedTime(
  { date, hour, theater }: { date: string; hour: string; theater: string },
): DraftTime | string {
  const startsAt = `${date}T${hour.slice(0, 5)}`;
  const theaterName = theater.trim().replace(/\s+/g, ' ');

  if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) return 'Choose a date and a time.';
  if (hasStarted({ startsAt })) return 'That time has already passed.';
  if (!theaterName) return 'Enter the theater.';
  if ([...theaterName].length > THEATER_NAME_LIMIT) {
    return `Use ${THEATER_NAME_LIMIT} characters or fewer for the theater.`;
  }

  return { city: null, format: null, showing: null, startsAt, theaterName };
}

/** The times chosen so far, soonest first. `offered` are those the plan has already. */
export function useDraft(offered: PlanTime[]) {
  const [times, setTimes] = useState<DraftTime[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const chosen = times.filter((time) => !isOffered(offered, time));

  return {
    /** Returns why the time can't be added, or null. */
    add(time: DraftTime): string | null {
      if (isOffered(offered, time)) return 'That time is already in the plan.';
      if (chosen.some((each) => keyOf(each) === keyOf(time))) return null;
      if (chosen.length + offered.length >= MOST_TIMES) return TOO_MANY_TIMES;

      setProblem(null);
      setTimes([...chosen, time].sort((left, right) => keyOf(left).localeCompare(keyOf(right))));

      return null;
    },
    chosen,
    /** Takes out times that have started by now. Returns whether there were none. */
    dropStarted(): boolean {
      const left = chosen.filter((time) => !hasStarted(time));
      setTimes(left);
      setProblem(left.length < chosen.length ? TIME_STARTED : null);

      return left.length === chosen.length;
    },
    offered,
    problem,
    remove(time: DraftTime) {
      setProblem(null);
      setTimes(chosen.filter((each) => keyOf(each) !== keyOf(time)));
    },
    setProblem,
  };
}

export type Draft = ReturnType<typeof useDraft>;
