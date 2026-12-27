import type { NormalizedMovieDetail } from '../tmdb/client';
import type { WatchlistMovie } from '../watchlist';

/** A person's answer: none yet, the times they marked, or that they can't. */
export type PlanAnswer = 'none' | 'times' | 'not_this_time';

/** A time someone wants to offer, checked. */
export interface NewPlanTime {
  city: string | null;
  format: string | null;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm with no offset. */
  startsAt: string;
  theaterName: string;
  timeZone: string;
}

export interface StoredPlanTime extends NewPlanTime {
  bookingUrl: string | null;
  id: string;
  /** The showtimes source it was found in, for the credit. Null when typed in. */
  source: string | null;
  ticketsUrl: string | null;
}

/** A plan as the database has it, for the server only. */
export interface StoredPlan {
  id: string;
  movie: WatchlistMovie;
  people: Array<{
    answer: PlanAnswer;
    going: boolean | null;
    markedTimeIds: string[];
    memberId: string;
  }>;
  pickedTimeId: string | null;
  /** Null once the person who started it is gone. */
  startedBy: string | null;
  times: StoredPlanTime[];
}

/** A plan the way one person in it is shown it. */
export interface PlanView {
  /** Whether the caller picks, changes and cancels. */
  canManage: boolean;
  /** To show wherever the plan's times are shown. */
  credits: Array<{ name: string; url: string }>;
  id: string;
  /** The day after its picked time, or after its last time if none was picked. */
  isOver: boolean;
  movie: WatchlistMovie;
  people: Array<{
    answer: PlanAnswer;
    going: boolean | null;
    id: string;
    isYou: boolean;
    name: string;
  }>;
  pickedTimeId: string | null;
  startedBy: string | null;
  times: Array<Omit<StoredPlanTime, 'source'> & { isPast: boolean; markedBy: string[] }>;
}

/**
 * Plans in the database. It works out who is asking from their access token, and
 * reads only what that person may see. `findMovieId` and `saveMovie` use the
 * service role instead.
 */
export interface FriendPlansRepository {
  findMovieId(tmdbId: number): Promise<number | null>;
  /** Null for a plan the caller may not see. */
  getPlan(planId: string): Promise<StoredPlan | null>;
  listPlans(): Promise<StoredPlan[]>;
  saveMovie(detail: NormalizedMovieDetail): Promise<{ id: number }>;
  /** Repeating it with the same id makes no second plan. */
  start(plan: {
    id: string;
    memberIds: string[];
    movieId: number;
    times: NewPlanTime[];
  }): Promise<void>;
}
