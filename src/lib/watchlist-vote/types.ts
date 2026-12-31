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

/** A movie as a vote offers it. */
export interface OfferedMovie {
  genres: string[];
  movie: WatchlistMovie;
  /** Null when the list has no order, or nobody placed this movie in it. */
  place: MoviePlace | null;
  runtimeMinutes: number | null;
}

export interface RankedMovie extends VoteTotals {
  tmdbId: number;
}

/** What one person sees of a vote. Never who gave an answer. */
export interface VoteView {
  everyoneFinished: boolean;
  id: string;
  /** Empty for someone who wasn't asked. */
  movies: Array<OfferedMovie & { yourAnswer: VoteAnswer | null }>;
  people: Array<ListPerson & { finished: boolean }>;
  /** Null until everyone has finished, and for someone who wasn't asked. */
  result: { movies: RankedMovie[]; nothingSuitsEveryone: boolean } | null;
  startedAt: string;
  youAreInIt: boolean;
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
  movies: Array<{ movieId: number; totals: VoteTotals | null; yourAnswer: VoteAnswer | null }>;
  people: Array<ListPerson & { finished: boolean }>;
  startedAt: string;
  youAreInIt: boolean;
}

/**
 * Votes, for the person it was made for. Everything that names a list refuses with
 * `list_not_found` unless they are on it, except the two reads that say so.
 */
export interface VoteRepository {
  /** False when not everyone has finished, so nothing was added. */
  addMovies(voteId: string, movieIds: number[]): Promise<boolean>;
  end(voteId: string): Promise<void>;
  finish(voteId: string): Promise<void>;
  /** Checks no access: call it only for a list the person was found to be on. */
  listItems(listId: string): Promise<WatchlistRow[]>;
  listMovies(movieIds: number[]): Promise<WatchlistMovieRow[]>;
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
  start(listId: string, memberIds: string[], movieIds: number[]): Promise<boolean>;
}
