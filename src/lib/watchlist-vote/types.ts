import type { WatchlistMovie, WatchlistMovieRow, WatchlistRow } from '../watchlist';

/** Someone on a shared list. `id` is their membership, never their account. */
export interface ListPerson {
  id: string;
  isYou: boolean;
  /** Null until they choose one. */
  name: string | null;
}

/** Where a movie is in an order that people made for the list. */
export interface MoviePlace {
  order: 'everyone' | 'list';
  /** 1 for the first. */
  position: number;
}

/** A movie as a vote offers it. */
export interface OfferedMovie {
  genres: string[];
  movie: WatchlistMovie;
  /** Always null until votes use the list's orders (MOV-720). */
  place: MoviePlace | null;
  runtimeMinutes: number | null;
}

export interface PickView {
  movie: WatchlistMovie;
  pickedAt: string;
  /** Null once that person has left the list. */
  pickedBy: string | null;
}

/**
 * Votes, for the person it was made for. Everything that names a list refuses with
 * `list_not_found` unless they are on it, except the two reads that say so.
 */
export interface VoteRepository {
  /** Checks no access: call it only for a list the person was found to be on. */
  listItems(listId: string): Promise<WatchlistRow[]>;
  listMovies(movieIds: number[]): Promise<WatchlistMovieRow[]>;
  listPeople(listId: string): Promise<ListPerson[]>;
  /**
   * Which of these movies any of these people has watched, never who. Checks no
   * access, like `listItems`.
   */
  listWatchedMovieIds(
    listId: string,
    memberIds: string[],
    movieIds: number[],
  ): Promise<ReadonlySet<number>>;
  readPick(
    listId: string,
  ): Promise<{ movieId: number; pickedAt: string; pickedBy: string | null } | null>;
  setName(listId: string, name: string): Promise<void>;
  setPick(listId: string, movieId: number): Promise<void>;
}
