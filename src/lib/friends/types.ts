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

/** One of a person's circles, for the server only. */
export interface OwnCircle {
  id: string;
  /** Longest in the circle first, so the first one is in charge. */
  members: CircleMember[];
  name: string;
  ownMemberId: string;
}

/** One of a person's circles, the way they are shown it. */
export interface CircleView {
  id: string;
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

/** The circle an invite link was for. */
export interface JoinedCircle {
  circleId: string;
  /** False if they were already in it. */
  joined: boolean;
}

/**
 * The signed-in person's circles in the database. The database works out who that
 * is from their access token. Methods marked "service role" don't ask it who is
 * calling, so their ids must come from a checked `userId` or from the circles found
 * with it, never straight from a request. A person's first circle is the one they
 * joined earliest.
 */
export interface FriendsRepository {
  /** Returns the circle's id. Works for someone in fewer than 10 circles. */
  createAnotherCircle(name: string, memberName: string): Promise<string>;
  /** The same, only for someone in no circle. */
  createCircle(name: string, memberName: string): Promise<string>;
  /** Service role. */
  findCircleByInviteHash(
    tokenHash: string,
  ): Promise<{ id: string; memberNames: string[]; name: string } | null>;
  /** The person's first circle. Service role. */
  getOwnCircle(userId: string): Promise<OwnCircle | null>;
  /** Service role. */
  hasLiveInviteLink(circleId: string): Promise<boolean>;
  /** `joinCircle` for someone in fewer than 10 circles. */
  joinAnotherCircle(tokenHash: string, memberName: string): Promise<JoinedCircle | null>;
  /** Null for an unavailable link. Refuses someone who is in any other circle. */
  joinCircle(tokenHash: string, memberName: string): Promise<JoinedCircle | null>;
  /** Does nothing for a circle they are not in. */
  leaveCircle(circleId: string): Promise<void>;
  /** The shared lists the person owns or has joined, in no particular order. */
  listCountableLists(userId: string): Promise<CountableList[]>;
  /** Every circle of the person, their first one first. Service role. */
  listOwnCircles(userId: string): Promise<OwnCircle[]>;
  listMovies(movieIds: number[]): Promise<WatchlistMovieRow[]>;
  /** The only way to read what a friend wants to see. */
  listSharedMovies(movieId?: number): Promise<SharedMovieRow[]>;
  removeMember(circleId: string, memberId: string): Promise<void>;
  /** Service role. */
  renameCircle(circleId: string, name: string): Promise<void>;
  /** Renames one place in one circle. Service role. */
  renameMember(memberId: string, name: string): Promise<void>;
  /** Returns when the new link expires. A null hash only revokes, and returns null. */
  rotateInviteLink(circleId: string, tokenHash: string | null): Promise<string | null>;
  /** False, with nothing changed, for no circle and for a list that can't be chosen. */
  setListCounts(watchlistId: string, counts: boolean): Promise<boolean>;
}
