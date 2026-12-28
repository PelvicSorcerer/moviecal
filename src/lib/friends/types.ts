import type { WatchlistMovie, WatchlistMovieRow } from '../watchlist';

/**
 * Someone in a circle, as the others see them. `id` belongs to this circle only.
 * It is not an account id, which no answer may carry.
 */
export interface CircleMember {
  id: string;
  joinedAt: string;
  name: string;
}

/** A person's circle, for the server only. */
export interface OwnCircle {
  id: string;
  /** Longest in the circle first, so the first one is in charge. */
  members: CircleMember[];
  name: string;
  ownMemberId: string;
}

/** A person's circle, the way they are shown it. */
export interface CircleView {
  isInCharge: boolean;
  members: Array<CircleMember & { isYou: boolean }>;
  name: string;
}

/** What the website's circle page starts from. */
export interface CircleAndInvite {
  circle: CircleView | null;
  hasInvite: boolean;
}

/** The raw link, which is shown once and never stored. */
export interface CircleInvite {
  expiresAt: string;
  inviteUrl: string;
}

export interface CirclePreview {
  alreadyJoined: boolean;
  circle: { memberNames: string[]; name: string };
}

/** A movie the caller wants to see, and who else in the circle does. */
export interface SharedMovie {
  /** Every friend named counts a shared list with this movie that the caller counts too. */
  alreadyKnown: boolean;
  memberIds: string[];
  movie: WatchlistMovie;
}

export interface SharedMovieRow {
  alreadyKnown: boolean;
  memberIds: string[];
  movieId: number;
}

/** One of the caller's shared lists, and whether they count its movies as wanted. */
export interface CountableList {
  counts: boolean;
  id: string;
  name: string;
}

/**
 * The signed-in person's circle in the database. The database works out who that
 * is from their access token, except for the methods that take a `userId` or a
 * circle's id. Those use the service role, so the caller must have checked them.
 */
export interface FriendsRepository {
  createCircle(name: string, memberName: string): Promise<void>;
  findCircleByInviteHash(
    tokenHash: string,
  ): Promise<{ id: string; memberNames: string[]; name: string } | null>;
  getOwnCircle(userId: string): Promise<OwnCircle | null>;
  hasLiveInviteLink(circleId: string): Promise<boolean>;
  /** False if they were already in this circle, and null for an unavailable link. */
  joinCircle(tokenHash: string, memberName: string): Promise<boolean | null>;
  leaveCircle(): Promise<void>;
  /** The shared lists the person owns or has joined, in no particular order. */
  listCountableLists(userId: string): Promise<CountableList[]>;
  listMovies(movieIds: number[]): Promise<WatchlistMovieRow[]>;
  /** The only way to read what a friend wants to see. */
  listSharedMovies(movieId?: number): Promise<SharedMovieRow[]>;
  removeMember(memberId: string): Promise<void>;
  renameCircle(circleId: string, name: string): Promise<void>;
  renameMember(userId: string, name: string): Promise<void>;
  /** Returns when the new link expires. A null hash only revokes, and returns null. */
  rotateInviteLink(tokenHash: string | null): Promise<string | null>;
  /** False, with nothing changed, for no circle and for a list that can't be chosen. */
  setListCounts(watchlistId: string, counts: boolean): Promise<boolean>;
}
