import { readImdbId } from '../imdb';
import { readFirstHomeRelease, readShowtimesDates } from '../showtimes/dates';
import { hasLeftNearHome, readTheaterStanding } from '../showtimes/near-home';
import type { NormalizedMovieDetail } from '../tmdb/client';

import {
  WatchlistAccessError,
  WatchlistDataError,
  WatchlistInputError,
  WatchlistNotFoundError,
} from './errors';
import type {
  AddWatchlistItemResult,
  AuthorizedWatchlistAccess,
  ListedWatchlistItem,
  ListPlace,
  WatchlistDetail,
  WatchlistItem,
  WatchlistMovie,
  WatchlistMovieRow,
  WatchlistRepository,
  WatchlistRow,
} from './types';

function readOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmedValue = value.trim();

  return trimmedValue ? trimmedValue : null;
}

/** UTC presentation for plural reads; the personal API keeps stored spelling. */
export function toUtcIsoString(value: string): string {
  const parsed = Date.parse(value);

  return Number.isNaN(parsed) ? value : new Date(parsed).toISOString();
}

function assertTmdbId(tmdbId: number): void {
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    throw new WatchlistInputError('A valid tmdb_id is required.');
  }
}

export function normalizeSharedWatchlistName(name: string): string {
  const normalizedName = name.trim().replace(/\s+/g, ' ');

  if (!normalizedName) {
    throw new WatchlistInputError('A shared watchlist name is required.');
  }

  if (normalizedName.length > 80) {
    throw new WatchlistInputError(
      'Shared watchlist names must be 80 characters or fewer.',
    );
  }

  return normalizedName;
}

/** A stored movie the way every endpoint shows it. */
export function mapWatchlistMovieRow(row: WatchlistMovieRow): WatchlistMovie {
  const metadata =
    typeof row.raw_json === 'object' &&
    row.raw_json !== null &&
    !Array.isArray(row.raw_json)
      ? row.raw_json
      : {};
  const imdbId = readImdbId(metadata.imdb_id);
  const showtimesDates = readShowtimesDates(row.release_date, metadata);

  return {
    id: row.id,
    tmdbId: row.tmdb_id,
    ...(imdbId ? { imdbId } : {}),
    title: row.title,
    releaseDate: row.release_date,
    ...(showtimesDates ? { showtimesDates } : {}),
    ...readTheaterStanding(
      { releaseDate: row.release_date, title: row.title, tmdbId: row.tmdb_id },
      row,
    ),
    posterPath: readOptionalString(metadata.poster_path),
    overview: readOptionalString(metadata.overview),
  };
}

export function mapWatchlistRow(row: WatchlistRow): WatchlistItem {
  if (!row.movie) {
    throw new WatchlistDataError('Watchlist item is missing movie metadata.');
  }

  return { id: row.id, addedAt: row.added_at, movie: mapWatchlistMovieRow(row.movie) };
}

/** On a list, a movie that is over near the person's home has left theaters. */
function mapListedWatchlistRow(
  row: WatchlistRow,
  today: string,
): Omit<ListedWatchlistItem, 'everyonesPlace' | 'ownPlace'> {
  const item = mapWatchlistRow(row);
  const hasLeft = hasLeftNearHome(item.movie, readFirstHomeRelease(row.movie?.raw_json), today);

  return {
    ...item,
    movie: hasLeft ? { ...item.movie, theaterStatus: 'left' } : item.movie,
    listPlace: typeof row.position === 'number' && row.placed_at
      ? { placedAt: row.placed_at, position: row.position, roughly: row.placed_roughly ?? false }
      : null,
  };
}

export async function requireWatchlistAccess(args: {
  actorUserId: string;
  repository: WatchlistRepository;
  requireEdit?: boolean;
  watchlistId: string;
}): Promise<AuthorizedWatchlistAccess> {
  const access = await args.repository.getWatchlistAccess(
    args.actorUserId,
    args.watchlistId,
  );

  if (access.status === 'not_found') {
    throw new WatchlistNotFoundError('Watchlist not found.');
  }

  if (access.status === 'forbidden') {
    throw new WatchlistAccessError('Watchlist access denied.');
  }

  if (args.requireEdit && !access.canEdit) {
    throw new WatchlistAccessError('Watchlist access denied.');
  }

  return access;
}

export async function listWatchlistItems(args: {
  actorUserId: string;
  repository: WatchlistRepository;
  watchlistId: string;
}): Promise<WatchlistItem[]> {
  await requireWatchlistAccess({
    actorUserId: args.actorUserId,
    repository: args.repository,
    watchlistId: args.watchlistId,
  });
  const rows = await args.repository.listItemsForWatchlist(args.watchlistId);

  return rows.map(mapWatchlistRow);
}

export async function getWatchlistDetail(args: {
  actorUserId: string;
  repository: WatchlistRepository;
  watchlistId: string;
}): Promise<WatchlistDetail> {
  const watchlistAccess = await requireWatchlistAccess({
    actorUserId: args.actorUserId,
    repository: args.repository,
    watchlistId: args.watchlistId,
  });
  const { id, kind } = watchlistAccess.watchlist;
  const isShared = kind === 'shared';
  const noPlaces: Record<string, ListPlace> = {};
  const [rows, canChange, onlyOwnerCanChange, ownPlaces, everyones] = await Promise.all([
    args.repository.listItemsForWatchlist(id),
    args.repository.canChangeListOrder(id),
    isShared && args.repository.isListOrderOwnerOnly(id),
    isShared ? args.repository.listOwnPlaces(args.actorUserId, id) : noPlaces,
    isShared ? args.repository.readEveryonesOrder(id) : null,
  ]);
  const everyonesPlaces = new Map(
    everyones?.itemIds.map((itemId, index) => [itemId, index + 1] as const),
  );
  const today = new Date().toISOString().slice(0, 10);
  const items = rows.map((row) => ({
    ...mapListedWatchlistRow(row, today),
    everyonesPlace: everyonesPlaces.get(row.id) ?? null,
    ownPlace: ownPlaces[row.id] ?? null,
  }));

  return {
    watchlist: watchlistAccess.watchlist,
    everyonesOrder: everyones
      && { orderCount: everyones.orderCount, peopleCount: everyones.peopleCount },
    listOrder: {
      arranged: items.some((item) => item.listPlace !== null),
      canChange,
      onlyOwnerCanChange,
    },
    ownOrder: { arranged: items.some((item) => item.ownPlace !== null), canChange: isShared },
    items,
  };
}

export async function addWatchlistItem(args: {
  actorUserId: string;
  getMovieDetails(tmdbId: number): Promise<NormalizedMovieDetail>;
  repository: WatchlistRepository;
  tmdbId: number;
  watchlistId: string;
}): Promise<AddWatchlistItemResult> {
  assertTmdbId(args.tmdbId);
  const watchlistAccess = await requireWatchlistAccess({
    actorUserId: args.actorUserId,
    repository: args.repository,
    requireEdit: true,
    watchlistId: args.watchlistId,
  });

  const detail = await args.getMovieDetails(args.tmdbId);
  const movie = await args.repository.upsertMovie(detail);
  const insertResult = await args.repository.insertItemForWatchlist(
    watchlistAccess.watchlist.id,
    movie.id,
  );

  if (insertResult.row) {
    return {
      created: true,
      item: mapWatchlistRow(insertResult.row),
      watchlist: watchlistAccess.watchlist,
    };
  }

  if (insertResult.errorCode === '23505') {
    const existingRow = await args.repository.findItemByMovieIdForWatchlist(
      watchlistAccess.watchlist.id,
      movie.id,
    );

    if (existingRow) {
      return {
        created: false,
        item: mapWatchlistRow(existingRow),
        watchlist: watchlistAccess.watchlist,
      };
    }
  }

  throw new WatchlistDataError('Could not save watchlist item.');
}

export async function removeWatchlistItem(args: {
  actorUserId: string;
  itemId: string;
  repository: WatchlistRepository;
  watchlistId: string;
}): Promise<void> {
  const watchlistAccess = await requireWatchlistAccess({
    actorUserId: args.actorUserId,
    repository: args.repository,
    requireEdit: true,
    watchlistId: args.watchlistId,
  });
  const deleted = await args.repository.deleteItemByIdForWatchlist(
    watchlistAccess.watchlist.id,
    args.itemId,
  );

  if (!deleted) {
    throw new WatchlistNotFoundError('Watchlist item not found.');
  }
}

export async function listPersonalWatchlistItems(args: {
  repository: WatchlistRepository;
  userId: string;
}): Promise<WatchlistItem[]> {
  const watchlist = await args.repository.ensurePersonalWatchlist(args.userId);

  return listWatchlistItems({
    actorUserId: args.userId,
    repository: args.repository,
    watchlistId: watchlist.id,
  });
}

export async function addPersonalWatchlistItem(args: {
  getMovieDetails(tmdbId: number): Promise<NormalizedMovieDetail>;
  repository: WatchlistRepository;
  tmdbId: number;
  userId: string;
}): Promise<AddWatchlistItemResult> {
  const watchlist = await args.repository.ensurePersonalWatchlist(args.userId);

  return addWatchlistItem({
    actorUserId: args.userId,
    getMovieDetails: args.getMovieDetails,
    repository: args.repository,
    tmdbId: args.tmdbId,
    watchlistId: watchlist.id,
  });
}

export async function removePersonalWatchlistItem(args: {
  itemId: string;
  repository: WatchlistRepository;
  userId: string;
}): Promise<void> {
  const watchlist = await args.repository.ensurePersonalWatchlist(args.userId);

  return removeWatchlistItem({
    actorUserId: args.userId,
    itemId: args.itemId,
    repository: args.repository,
    watchlistId: watchlist.id,
  });
}
