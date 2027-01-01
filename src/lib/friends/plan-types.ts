import type { ShowtimesSourceId } from '../showtimes/shared';
import type { NormalizedMovieDetail } from '../tmdb/client';
import type { WatchlistMovie } from '../watchlist';

/** A person's answer: none yet, the times they marked, or that they can't. */
export type PlanAnswer = 'none' | 'times' | 'not_this_time';

/** A time someone wants to offer, checked, before the server has looked it up. */
export interface NewPlanTime {
  city: string | null;
  format: string | null;
  /** The showing it was chosen from, if any, and the search that listed it. */
  showing: { date: string; id: string; source: string; zip: string } | null;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm with no offset. */
  startsAt: string;
  theaterName: string;
  timeZone: string;
}

/** Only ever from the server's own lookup, never from a request. */
export interface PlanTimeLinks {
  /** In the source's own words, such as "Auditorium 11". Null when it doesn't say. */
  auditorium: string | null;
  bookingUrl: string | null;
  source: ShowtimesSourceId;
  ticketsUrl: string | null;
}

export type ConfirmedPlanTime = Omit<NewPlanTime, 'showing'> & { links: PlanTimeLinks | null };

export interface StoredPlanTime extends Omit<NewPlanTime, 'showing'> {
  auditorium: string | null;
  bookingUrl: string | null;
  id: string;
  /** The showtimes source it was found in, for the credit. Null when typed in. */
  source: string | null;
  ticketsUrl: string | null;
}

/** A plan as the database has it, for the server only. */
export interface StoredPlan {
  /** The one circle that everyone in it belongs to. */
  circleId: string;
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
  /** The caller's circle that the plan is with. */
  circle: { id: string; name: string };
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
 * reads only what that person may see. `findMovieId`, `saveMovie` and `saveLinks`
 * use the service role instead.
 */
export interface FriendPlansRepository {
  /** Returns the times' ids in the order given. */
  addTimes(planId: string, times: ConfirmedPlanTime[]): Promise<string[]>;
  answer(planId: string, timeIds: string[], notThisTime: boolean): Promise<void>;
  cancel(planId: string): Promise<void>;
  findMovieId(tmdbId: number): Promise<number | null>;
  /** Null for a plan the caller may not see. */
  getPlan(planId: string): Promise<StoredPlan | null>;
  listPlans(): Promise<StoredPlan[]>;
  pick(planId: string, timeId: string): Promise<void>;
  /** Only fills in times that have no source yet. */
  saveLinks(planId: string, links: Map<string, PlanTimeLinks>): Promise<void>;
  saveMovie(detail: NormalizedMovieDetail): Promise<{ id: number }>;
  setGoing(planId: string, timeId: string, isGoing: boolean): Promise<void>;
  /** Repeating it with the same id makes no second plan. */
  start(plan: {
    id: string;
    /** All in one circle of the caller's, which is then the plan's. */
    memberIds: string[];
    movieId: number;
    times: ConfirmedPlanTime[];
  }): Promise<string[]>;
}
