import { readId } from '../friends/read-id';
import { WatchlistAccessError, WatchlistNotFoundError } from './errors';
import { getWatchlistDetail, toUtcIsoString } from './items';
import { paginateById, type Page, type PageRequest } from './pagination';
import { listUserWatchlists } from './shared';
import type {
  EveryonesOrderState,
  ListedWatchlistItem,
  ListToPlaceIn,
  ListOrderState,
  ListPlace,
  OwnerControlledOrderState,
  WatchedMovies,
  WatchlistDetail,
  WatchlistItem,
  WatchlistKind,
  WatchlistMembershipRole,
  WatchlistRepository,
  WatchlistSummary,
} from './types';
import { listWatchedMovies } from './watched';

export interface AuthorizedWatchlistView {
  canEdit: boolean;
  id: string;
  kind: WatchlistKind;
  name: string;
  ownerUserId: string;
  role: WatchlistMembershipRole;
}

export interface PageMetadata {
  limit: number;
  nextCursor: string | null;
}

export interface AuthorizedWatchlistsPage {
  page: PageMetadata;
  watchlists: AuthorizedWatchlistView[];
}

export interface AuthorizedWatchlistDetailPage {
  items: AuthorizedWatchlistItem[];
  /** The three orders are about the whole list, not only this page of it. */
  everyonesOrder: EveryonesOrderState | null;
  listOrder: OwnerControlledOrderState;
  ownOrder: ListOrderState;
  page: PageMetadata;
  watchlist: AuthorizedWatchlistView;
}

/** A list item with when the caller, and nobody else, watched its movie. */
export interface AuthorizedWatchlistItem extends ListedWatchlistItem {
  watchedAt: string | null;
}

export function resolveWatchlistRole(args: {
  actorUserId: string;
  watchlist: WatchlistSummary;
}): WatchlistMembershipRole {
  return args.watchlist.ownerUserId === args.actorUserId ? 'owner' : 'editor';
}

export function toAuthorizedWatchlistView(args: {
  actorUserId: string;
  watchlist: WatchlistSummary;
}): AuthorizedWatchlistView {
  return {
    canEdit: args.watchlist.canEdit,
    id: args.watchlist.id,
    kind: args.watchlist.kind,
    name: args.watchlist.name,
    ownerUserId: args.watchlist.ownerUserId,
    role: resolveWatchlistRole(args),
  };
}

export function orderWatchlistItemsForRead<T extends WatchlistItem>(items: T[]): T[] {
  return [...items].sort((left, right) => {
    if (left.addedAt !== right.addedAt) {
      return left.addedAt < right.addedAt ? 1 : -1;
    }

    if (left.id === right.id) {
      return 0;
    }

    return left.id < right.id ? -1 : 1;
  });
}

function toPageMetadata<TEntry>(page: Page<TEntry>): PageMetadata {
  return {
    limit: page.limit,
    nextCursor: page.nextCursor,
  };
}

export async function listAuthorizedWatchlists(args: {
  page: PageRequest;
  repository: WatchlistRepository;
  userId: string;
}): Promise<AuthorizedWatchlistsPage> {
  const watchlists = await listUserWatchlists({
    repository: args.repository,
    userId: args.userId,
  });
  const ordered = [...watchlists].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'personal' ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const page = paginateById(ordered, (watchlist) => watchlist.id, args.page);

  return {
    page: toPageMetadata(page),
    watchlists: page.entries.map((watchlist) =>
      toAuthorizedWatchlistView({ actorUserId: args.userId, watchlist }),
    ),
  };
}

const withUtcPlacedAt = (place: ListPlace | null) =>
  place && { ...place, placedAt: toUtcIsoString(place.placedAt) };

export async function getAuthorizedWatchlistDetail(args: {
  actorUserId: string;
  page: PageRequest;
  repository: WatchlistRepository;
  watchlistId: string;
}): Promise<AuthorizedWatchlistDetailPage> {
  const detail = await getWatchlistDetail({
    actorUserId: args.actorUserId,
    repository: args.repository,
    watchlistId: args.watchlistId,
  }).catch((error: unknown) => {
    if (error instanceof WatchlistAccessError) {
      throw new WatchlistNotFoundError('Watchlist not found.');
    }

    throw error;
  });
  const page = paginateById(
    orderWatchlistItemsForRead(detail.items.map((item) => ({
      ...item,
      addedAt: toUtcIsoString(item.addedAt),
      listPlace: withUtcPlacedAt(item.listPlace),
      ownPlace: withUtcPlacedAt(item.ownPlace),
    }))),
    (item) => item.id,
    args.page,
  );

  const watched = await listWatchedMovies({
    items: page.entries,
    repository: args.repository,
    userId: args.actorUserId,
  });

  return {
    items: page.entries.map((item) => {
      const watchedAt = watched[item.movie.id];

      return { ...item, watchedAt: watchedAt ? toUtcIsoString(watchedAt) : null };
    }),
    everyonesOrder: detail.everyonesOrder,
    listOrder: detail.listOrder,
    ownOrder: detail.ownOrder,
    page: toPageMetadata(page),
    watchlist: toAuthorizedWatchlistView({
      actorUserId: args.actorUserId,
      watchlist: detail.watchlist,
    }),
  };
}

export function toListToPlaceIn(
  { items, listOrder, ownOrder, watchlist }: WatchlistDetail,
  watched: WatchedMovies,
): ListToPlaceIn {
  return { items: items.filter((item) => !watched[item.movie.id]), listOrder, ownOrder, watchlist };
}

/** Reads a list to place a movie in one of its orders. */
export async function getListToPlaceIn(args: {
  actorUserId: string;
  repository: WatchlistRepository;
  watchlistId: string;
}): Promise<ListToPlaceIn> {
  const watchlistId = readId(args.watchlistId);

  if (!watchlistId) throw new WatchlistNotFoundError('Watchlist not found.');

  const detail = await getWatchlistDetail({ ...args, watchlistId });
  const watched = await listWatchedMovies({
    items: detail.items, repository: args.repository, userId: args.actorUserId,
  });

  return toListToPlaceIn(detail, watched);
}
