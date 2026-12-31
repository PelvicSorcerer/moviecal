import type { MovieToFind, TonightAnswer } from '../showtimes/tonight';
import type { WatchlistVoteAnswer } from '../supabase/database';
import type { HomeViewing } from '../tmdb/client';
import type { WatchlistMovie, WatchlistMovieRow, WatchlistRow } from '../watchlist';

export type VoteAnswer = WatchlistVoteAnswer;
export type VoteTotals = Record<VoteAnswer, number>;

/** Someone on a shared list. `id` is their membership, never their account. */
export interface ListPerson {
  id: string;
  isYou: boolean;
  /** Null until they choose one. */
  name: string | null;
}

/** Where a movie is in an order that people made for the list. Never in one person's own. */
export interface MoviePlace {
  order: 'everyone' | 'list';
  /** 1 for the first. */
  position: number;
}

/** By movie id. A movie nobody placed isn't in it. */
export type MoviePlaces = ReadonlyMap<number, MoviePlace>;

/** Asks about one movie by its TMDb id, and never says who wants to know. May fail or be slow. */
export type LookUpAtHome = (tmdbId: number) => Promise<HomeViewing>;

/** Where people are watching. */
export type VotePlace = 'home' | 'theater';

/** Can be near someone's home. Never log it, and give it only to the people asked. */
export interface TheaterArea {
  /** The starter's calendar day, YYYY-MM-DD. */
  date: string;
  zip: string;
}

/** Anyone on the list may have sent its words and link: escape them where shown. */
export interface VoteShowing {
  bookingUrl: string | null;
  city: string | null;
  distanceMiles: number | null;
  format: string | null;
  source: string;
  /** The theater's own clock, as YYYY-MM-DDTHH:mm. */
  startsAt: string;
  /** The exact moment, ISO 8601. */
  startsAtMoment: string;
  theaterName: string;
}

/** By movie id. */
export type VoteShowings = ReadonlyMap<number, VoteShowing[]>;

export interface ShowtimesCredit {
  name: string;
  url: string;
}

/** A movie as a vote offers it. */
export interface OfferedMovie {
  genres: string[];
  movie: WatchlistMovie;
  /** Null when the list has no order, or nobody placed this movie in it. */
  place: MoviePlace | null;
  runtimeMinutes: number | null;
  /** Only in a theater vote: those still ahead, soonest first, and never empty. */
  showings?: VoteShowing[];
}

export interface RankedMovie extends VoteTotals {
  tmdbId: number;
}

/** What one person sees of a vote. Never who gave an answer. */
export interface VoteView {
  /** Of a theater vote, for the people asked: whoever its showings must be credited to. */
  credits?: ShowtimesCredit[];
  /** Of a theater vote, for the people asked, as `zip` and `ranOut`. */
  date?: string;
  everyoneFinished: boolean;
  id: string;
  /** Empty for someone who wasn't asked. */
  movies: Array<OfferedMovie & { yourAnswer: VoteAnswer | null }>;
  people: Array<ListPerson & { finished: boolean }>;
  place: VotePlace;
  /** How many movies had their last showing start. They are not in `movies`. */
  ranOut?: number;
  /** Null until everyone has finished, and for someone who wasn't asked. */
  result: { movies: RankedMovie[]; nothingSuitsEveryone: boolean } | null;
  startedAt: string;
  youAreInIt: boolean;
  zip?: string;
}

export interface PickView {
  movie: WatchlistMovie;
  pickedAt: string;
  /** Null once that person has left the list. */
  pickedBy: string | null;
}

export interface StoredVote {
  everyoneFinished: boolean;
  id: string;
  movies: Array<{
    movieId: number;
    /** Only in a theater vote. */
    showings?: VoteShowing[];
    totals: VoteTotals | null;
    yourAnswer: VoteAnswer | null;
  }>;
  people: Array<ListPerson & { finished: boolean }>;
  place: VotePlace;
  startedAt: string;
  /** Null in a vote for home, and for someone who wasn't asked. */
  theater: (TheaterArea & { ranOut: number }) | null;
  youAreInIt: boolean;
}

/**
 * Votes, for the person it was made for. Everything that names a list refuses with
 * `list_not_found` unless they are on it, except the two reads that say so.
 */
export interface VoteRepository {
  /** False when not everyone has finished, so nothing was added. */
  addMovies(voteId: string, movieIds: number[], showings?: VoteShowings): Promise<boolean>;
  end(voteId: string): Promise<void>;
  /**
   * Which of these movies, best first, still play near a ZIP code. A search that has to
   * ask the showtimes services counts against the person's daily limit.
   */
  findPlaying(area: TheaterArea, movies: MovieToFind[]): Promise<TonightAnswer>;
  finish(voteId: string): Promise<void>;
  /**
   * Whether the list's open vote keeps another from starting. One for a theater whose
   * movies all ran out doesn't, and only this tells that to someone who wasn't asked.
   */
  isUnderWay(listId: string): Promise<boolean>;
  /** Checks no access: call it only for a list the person was found to be on. */
  listItems(listId: string): Promise<WatchlistRow[]>;
  listMovies(movieIds: number[]): Promise<WatchlistMovieRow[]>;
  /** The list items a vote has offered, also those that ran out. Only for someone in it. */
  listOfferedItemIds(voteId: string): Promise<ReadonlySet<string>>;
  listPeople(listId: string): Promise<ListPerson[]>;
  /**
   * The places in the one order votes go by now: everyone's when the list has it, else
   * the list's own, else none. Call it only for a list the person was found to be on.
   */
  listPlaces(listId: string): Promise<MoviePlaces>;
  /**
   * Which of these movies any of these people has watched, never who. Checks no
   * access, like `listItems`.
   */
  listWatchedMovieIds(
    listId: string,
    memberIds: string[],
    movieIds: number[],
  ): Promise<ReadonlySet<number>>;
  lookUpAtHome: LookUpAtHome;
  readPick(
    listId: string,
  ): Promise<{ movieId: number; pickedAt: string; pickedBy: string | null } | null>;
  readVote(listId: string): Promise<StoredVote | null>;
  saveAnswers(voteId: string, answers: Record<number, VoteAnswer>): Promise<void>;
  setName(listId: string, name: string): Promise<void>;
  setPick(listId: string, movieId: number): Promise<void>;
  /** False when a vote was open already. That one stays as it is. */
  start(
    listId: string,
    memberIds: string[],
    movieIds: number[],
    theater?: TheaterArea & { showings: VoteShowings },
  ): Promise<boolean>;
}
