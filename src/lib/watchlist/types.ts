import type { NearbyTheaters } from '../showtimes/near-home';
import type { NearHome, ShowtimesDates, TheaterStatus } from '../showtimes/shared';
import type { TheaterCheck } from '../showtimes/theater-status';
import type { Json } from '../supabase/database';
import type { NormalizedMovieDetail } from '../tmdb/client';

export interface WatchlistMovie {
  id: number;
  /** Left out when the stored details have no IMDb id. */
  imdbId?: string;
  /** For the signed-in person alone. Every server answer has it; only the movies browser tests save don't. */
  nearHome?: NearHome;
  overview: string | null;
  posterPath: string | null;
  releaseDate: string | null;
  /** Left out when it has none to expect, such as a movie that is only streaming. */
  showtimesDates?: ShowtimesDates;
  theaterStatus: TheaterStatus;
  title: string;
  tmdbId: number;
}

export interface WatchlistItem {
  addedAt: string;
  id: string;
  movie: WatchlistMovie;
}

/**
 * The orders people can change: the list's own, the same for everyone on it, and on a
 * shared list the signed-in person's, which nobody else may learn of.
 */
export type ChangeableOrder = 'list' | 'own';

/** The orders a list can be shown in. Everyone's is made from their own ones. */
export type PeoplesOrder = ChangeableOrder | 'everyones';

export interface OrderTarget {
  order: ChangeableOrder;
  watchlistId: string;
}

/** Where someone put a movie in one of those orders. */
export interface ListPlace {
  /** When it was last placed. Being shifted by another movie's move doesn't count. */
  placedAt: string;
  /** Lowest first. For comparing only: there are gaps, and it can change when others move. */
  position: number;
  /** Whether that was a close call. */
  roughly: boolean;
}

/** An item as the list itself shows it. */
export interface ListedWatchlistItem extends WatchlistItem {
  /**
   * Counted from 1 in everyone's order. Null when there is none, and for a movie
   * nobody placed.
   */
  everyonesPlace: number | null;
  /** Null until someone places it. */
  listPlace: ListPlace | null;
  /** Null until the signed-in person places it in their own order. */
  ownPlace: ListPlace | null;
}

type PlaceInList = Pick<ListPlace, 'position'> & Partial<ListPlace>;

/** An item on a list's page, which also works without a place. */
export type ItemInList = WatchlistItem & {
  everyonesPlace?: number | null;
  listPlace?: PlaceInList | null;
  ownPlace?: PlaceInList | null;
};

export interface ListOrderState {
  /** Whether anyone has placed a movie. */
  arranged: boolean;
  /** Whether this person can change the order. */
  canChange: boolean;
}

/** The list's own order, whose owner decides who can change it. */
export interface OwnerControlledOrderState extends ListOrderState {
  /** The owner's choice. False is everyone who can edit the list, and always so on a personal list. */
  onlyOwnerCanChange: boolean;
}

/**
 * How many people's orders everyone's order is made from, and how many people are on
 * the list. Never who.
 */
export interface EveryonesOrderState {
  orderCount: number;
  peopleCount: number;
}

/** When the signed-in person watched each movie, keyed by movie id. */
export type WatchedMovies = Record<number, string>;

/** Where one movie stands for the signed-in person. */
export interface MovieListState {
  /** The person's lists that hold the movie, personal list first. */
  lists: Array<{ itemId: string; name: string; watchlistId: string }>;
  watchedAt: string | null;
}

export type WatchlistKind = 'personal' | 'shared';
export type WatchlistMembershipRole = 'owner' | 'editor';

/** What the Watchlists page says about one list, for the person viewing it. */
export interface WatchlistOverviewSummary {
  movieCount: number;
  /**
   * The soonest unwatched movies still to come out, one per release date,
   * soonest first. It reaches back a day, so that the viewer's own date can
   * pick which one is next.
   */
  upcomingReleases: Array<{ releaseDate: string; title: string }>;
  toWatchCount: number;
}

export interface WatchlistSummary {
  canEdit: boolean;
  id: string;
  kind: WatchlistKind;
  name: string;
  ownerUserId: string;
}

export interface WatchlistMember {
  acceptedAt: string | null;
  id: string;
  invitedByUserId: string | null;
  role: WatchlistMembershipRole;
  userId: string;
  watchlistId: string;
}

/**
 * A member row plus the account email behind it. Email is private metadata: it
 * is resolved through the service-role-only auth lookup and is only ever
 * produced by an operation that has already proved the actor owns the list.
 */
export interface WatchlistMemberProfile extends WatchlistMember {
  email: string | null;
}

export interface WatchlistInviteLink {
  createdAt: string;
  createdByUserId: string;
  expiresAt: string | null;
  id: string;
  revokedAt: string | null;
  watchlistId: string;
}

export interface ResolvedWatchlistInvite {
  inviteLink: WatchlistInviteLink;
  watchlist: WatchlistSummary;
}

export interface WatchlistMovieRow {
  id: number;
  /** Added by the repository, for the person asking. Not a column. */
  nearby_theaters?: NearbyTheaters | null;
  raw_json: Json;
  release_date: string | null;
  /** Added by the repository, not a column. */
  theater_check?: TheaterCheck | null;
  title: string;
  tmdb_id: number;
  updated_at: string;
}

export interface WatchlistRow {
  added_at: string;
  id: string;
  movie: WatchlistMovieRow | null;
  /** These three are left out where the order doesn't matter. */
  placed_at?: string | null;
  placed_roughly?: boolean;
  position?: number | null;
}

export interface AuthorizedWatchlistAccess {
  canEdit: boolean;
  status: 'authorized';
  watchlist: WatchlistSummary;
}

export type WatchlistAccessResult =
  | AuthorizedWatchlistAccess
  | { status: 'forbidden' }
  | { status: 'not_found' };

export interface AcceptedWatchlistInviteResult {
  joined: boolean;
  watchlist: WatchlistSummary;
}

/**
 * What an invite link holder may see before joining. Deliberately not a
 * `WatchlistSummary`: a holder who has not joined gets no list or owner id.
 */
export interface WatchlistInvitePreview {
  /** Joining would add the list's movies to the actor's calendar feed. */
  addsToCalendar: boolean;
  alreadyJoined: boolean;
  watchlist: { name: string };
}

export interface CreatedWatchlistInviteLinkResult {
  inviteUrl: string;
  watchlist: WatchlistSummary;
}

/**
 * Result of a permanent owner-only shared-watchlist deletion. `watchlist` is
 * the summary as it stood immediately before the delete, so a consumer can
 * confirm what it removed without reading a row that no longer exists.
 */
export interface DeletedSharedWatchlistResult {
  deleted: true;
  watchlist: WatchlistSummary;
}

/** For each movie (by TMDb id), the lists it is on and its item id there. */
export type SavedMovies = Record<number, Record<string, string>>;

export interface WatchlistRepository {
  findMovieByTmdbId(tmdbId: number): Promise<WatchlistMovieRow | null>;
  createWatchlist(args: {
    kind: WatchlistKind;
    name: string;
    ownerUserId: string;
  }): Promise<WatchlistSummary>;
  deleteItemByIdForWatchlist(
    watchlistId: string,
    itemId: string,
  ): Promise<boolean>;
  /**
   * Permanently deletes one shared watchlist together with its items,
   * memberships, and invite-link hashes, as a single atomic persistence
   * operation. Resolves `false` — never throws — when no row matched the
   * owner-and-shared constraint, which is also how an already-deleted list and
   * a list the caller does not own are reported.
   */
  deleteSharedWatchlistOwnedBy(args: {
    ownerUserId: string;
    watchlistId: string;
  }): Promise<boolean>;
  ensurePersonalWatchlist(userId: string): Promise<WatchlistSummary>;
  /**
   * Join `actorUserId`, which must be the authenticated user, to the list behind a live invite link, in one
   * transaction that rechecks the link under the rotation lock. Resolves `null`
   * for every unavailable link and never changes an accepted membership.
   */
  acceptInviteByTokenHash(args: {
    actorUserId: string;
    tokenHash: string;
  }): Promise<AcceptedWatchlistInviteResult | null>;
  /** Atomically revoke the old link and optionally replace it with a seven-day link. */
  rotateInviteLink(args: {
    tokenHash: string | null;
    watchlistId: string;
  }): Promise<WatchlistInviteLink | null>;
  findItemByMovieIdForWatchlist(
    watchlistId: string,
    movieId: number,
  ): Promise<WatchlistRow | null>;
  /** The movie behind one list item, or null when the item is not on that list. */
  findMovieIdForItem(watchlistId: string, itemId: string): Promise<number | null>;
  findMembershipByIdForWatchlist(
    watchlistId: string,
    membershipId: string,
  ): Promise<WatchlistMember | null>;
  findMembershipForUser(
    watchlistId: string,
    userId: string,
  ): Promise<WatchlistMember | null>;
  findInviteLinkByTokenHash(
    tokenHash: string,
  ): Promise<ResolvedWatchlistInvite | null>;
  getActiveInviteLinkForWatchlist(
    watchlistId: string,
  ): Promise<WatchlistInviteLink | null>;
  getWatchlistAccess(
    actorUserId: string,
    watchlistId: string,
  ): Promise<WatchlistAccessResult>;
  insertItemForWatchlist(
    watchlistId: string,
    movieId: number,
  ): Promise<{ errorCode: string | null; row: WatchlistRow | null }>;
  listItemsForWatchlist(watchlistId: string): Promise<WatchlistRow[]>;
  /** The ids of the movies on one list, without the movies' details. */
  listSavedMovies(
    watchlistId: string,
  ): Promise<Array<{ itemId: string; tmdbId: number }>>;
  listMemberEmailsByUserId(
    userIds: string[],
  ): Promise<Record<string, string | null>>;
  listMembersForWatchlist(
    watchlistId: string,
    options?: { includePending?: boolean },
  ): Promise<WatchlistMember[]>;
  listTrackedMovies(): Promise<WatchlistMovieRow[]>;
  /**
   * The user's own watched marks among `movieIds`. Marks are private: like
   * `markMovieWatched` and `unmarkMovieWatched`, implementations must act as the
   * signed-in user, never with a service-role client.
   */
  listWatchedMovies(userId: string, movieIds: number[]): Promise<WatchedMovies>;
  listWatchlistsForUser(userId: string): Promise<WatchlistSummary[]>;
  /** Marks a movie as watched and returns when. An existing mark keeps its date. */
  markMovieWatched(userId: string, movieId: number): Promise<string>;
  removeMembershipFromWatchlist(
    watchlistId: string,
    membershipId: string,
  ): Promise<boolean>;
  /**
   * Commits a new name for one shared watchlist and returns the row as
   * committed, or null when no row was updated (missing, personal, or the
   * acting user may not rename it). Implementations must write as the acting
   * user, never with a service-role client, so the database's owner/accepted
   * editor rules stay in force independently of the domain's own check.
   * Concurrent calls are last-successful-write-wins.
   */
  renameWatchlist(args: {
    name: string;
    watchlistId: string;
  }): Promise<WatchlistSummary | null>;
  /**
   * Whether the signed-in person can change the list's order. Like everything below
   * about orders, implementations must act as that person, never with a service-role
   * client: the database decides who may.
   */
  canChangeListOrder(watchlistId: string): Promise<boolean>;
  /** Whether any movie has a place in the list's order. False when the person can't see the list. */
  isListArranged(watchlistId: string): Promise<boolean>;
  /** Whether the owner keeps changes to the list's order to themselves. False when the person can't see the list. */
  isListOrderOwnerOnly(watchlistId: string): Promise<boolean>;
  /**
   * Throws `WatchlistAccessError` for anyone but the owner, also when there is no such
   * list, and `WatchlistInputError` for a list that isn't shared.
   */
  setListOrderOwnerOnly(args: { onlyOwner: boolean; watchlistId: string }): Promise<void>;
  /** The user's own places on a list, keyed by item id. */
  listOwnPlaces(userId: string, watchlistId: string): Promise<Record<string, ListPlace>>;
  /**
   * Everyone's order of a shared list, or null while fewer than two people have one.
   * Throws `WatchlistAccessError` for a list that isn't shared.
   */
  readEveryonesOrder(
    watchlistId: string,
  ): Promise<(EveryonesOrderState & { itemIds: string[] }) | null>;
  /**
   * The four that change an order throw `WatchlistAccessError` for someone who can't
   * change it, also when there is no such list. It is a `WatchlistOrderOwnerOnlyError`
   * when the owner's choice is why. Placing and unplacing throw
   * `WatchlistNotFoundError` for a movie that isn't on the list.
   */
  clearListOrder(target: OrderTarget): Promise<void>;
  /** Throws `WatchlistOrderChangedError` when the movie to go after has no place. */
  placeItemInListOrder(args: OrderTarget & {
    afterItemId: string | null;
    itemId: string;
    roughly: boolean;
  }): Promise<void>;
  placeItemsLastInListOrder(args: OrderTarget & { itemIds: string[] }): Promise<number>;
  unplaceItemInListOrder(args: OrderTarget & { itemId: string }): Promise<void>;
  /** Clears the user's mark. Does nothing when there is none. */
  unmarkMovieWatched(userId: string, movieId: number): Promise<void>;
  upsertMovie(detail: NormalizedMovieDetail): Promise<{ id: number }>;
}

export interface AddWatchlistItemResult {
  created: boolean;
  item: WatchlistItem;
  watchlist: WatchlistSummary;
}

export interface WatchlistDetail {
  /** Null while fewer than two people on the list have an order of their own. */
  everyonesOrder: EveryonesOrderState | null;
  items: ListedWatchlistItem[];
  listOrder: OwnerControlledOrderState;
  /** The signed-in person's. They can keep one only on a shared list. */
  ownOrder: ListOrderState;
  watchlist: WatchlistSummary;
}

/** What it takes to place a movie on a list: only the movies the person still wants to watch. */
export type ListToPlaceIn = Pick<WatchlistDetail, 'items' | 'listOrder' | 'ownOrder' | 'watchlist'>;

/** One movie in the calendar feed, with the names of the lists it is on. */
export interface CalendarWatchlistItem extends WatchlistItem {
  watchlistNames: string[];
}

export type CalendarWatchlistItemCandidate = {
  item: WatchlistItem;
  watchlistId: string;
  watchlistKind: WatchlistKind;
  watchlistName: string;
};
