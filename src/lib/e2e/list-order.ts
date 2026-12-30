import { NextResponse, type NextRequest } from 'next/server';

import { createAccessTokenCookieOptions, type CookieValueReader } from '../auth/cookies';
import { apiError, handleDomainError } from '../api/response';
import type { ChangeableOrder, WatchlistDetail, WatchlistItem, WatchlistSummary } from '../watchlist';
import { toListToPlaceIn } from '../watchlist';
import { changePlacedIds, type OrderChange } from '../watchlist/arrange';
import { WatchlistOrderOwnerOnlyError } from '../watchlist/errors';
import {
  E2E_COOKIE_MAX_AGE_SECONDS,
  E2E_LIST_ORDERS_COOKIE,
  findE2EWatchlist,
  isE2ETestModeEnabled,
  readE2ETheaterStanding,
  readE2EUser,
  readE2EWatchedMovies,
  readE2EWatchlistItemsForWatchlist,
} from './fixtures';
import { listE2EWatchlistMembers } from './shared-watchlists';

/** The placed items of each arranged list, and of each person's own order of one, in order. */
export function readE2EListOrders(reader: CookieValueReader): Record<string, string[]> {
  const rawValue = isE2ETestModeEnabled() ? reader.get(E2E_LIST_ORDERS_COOKIE)?.value : undefined;

  try {
    return rawValue ? (JSON.parse(rawValue) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

/** Kept beside the orders: the lists whose order only the owner can change. */
const ONLY_OWNER_KEY = 'only-owner';

const isOnlyOwner = (reader: CookieValueReader, watchlistId: string) => (
  (readE2EListOrders(reader)[ONLY_OWNER_KEY] ?? []).includes(watchlistId)
);

const ownOrderKey = (watchlistId: string, userId: string) => `${watchlistId}:${userId}`;

function readPlacedIds(reader: CookieValueReader, watchlistId: string, key: string): string[] {
  const itemIds = readE2EWatchlistItemsForWatchlist(reader, watchlistId).map((item) => item.id);

  return (readE2EListOrders(reader)[key] ?? []).filter((id) => itemIds.includes(id));
}

/** The movies on people's own orders by average place, as the database works it out. */
function averageOrders(orders: string[][], items: WatchlistItem[]): string[] {
  const averages = items
    .filter((item) => orders.some((order) => order.includes(item.id)))
    .map(({ addedAt, id }) => {
      // Not placed counts as one below that person's last movie.
      const places = orders.map((order) => (order.includes(id) ? order.indexOf(id) : order.length));

      return { addedAt, id, total: places.reduce((sum, place) => sum + place, 0), worst: Math.max(...places) };
    });

  return averages
    .sort((left, right) => left.total - right.total || left.worst - right.worst
      || left.addedAt.localeCompare(right.addedAt) || left.id.localeCompare(right.id))
    .map((item) => item.id);
}

/** What `getWatchlistDetail` gives, with the orders from the cookie. */
export function readE2EWatchlistDetail(
  reader: CookieValueReader,
  watchlist: WatchlistSummary,
  userId: string,
): WatchlistDetail {
  const isShared = watchlist.kind === 'shared';
  const onlyOwnerCanChange = isOnlyOwner(reader, watchlist.id);
  const items = readE2EWatchlistItemsForWatchlist(reader, watchlist.id);
  const placedIds = readPlacedIds(reader, watchlist.id, watchlist.id);
  const readOwn = (id: string) => (
    isShared ? readPlacedIds(reader, watchlist.id, ownOrderKey(watchlist.id, id)) : []
  );
  const ownIds = readOwn(userId);
  const people = [
    watchlist.ownerUserId, ...listE2EWatchlistMembers(reader, watchlist.id).map((member) => member.userId),
  ];
  const orders = people.map(readOwn).filter((ids) => ids.length > 0);
  const everyonesIds = orders.length > 1 ? averageOrders(orders, items) : [];
  const placeIn = (ids: string[], item: WatchlistItem) => (
    ids.includes(item.id) ? { placedAt: item.addedAt, position: ids.indexOf(item.id), roughly: false } : null
  );

  return {
    everyonesOrder: orders.length > 1 ? { orderCount: orders.length, peopleCount: people.length } : null,
    items: items.map((item) => ({
      ...item,
      movie: { ...item.movie, nearHome: readE2ETheaterStanding(reader, item.movie.tmdbId).nearHome },
      everyonesPlace: everyonesIds.includes(item.id) ? everyonesIds.indexOf(item.id) + 1 : null,
      listPlace: placeIn(placedIds, item),
      ownPlace: placeIn(ownIds, item),
    })),
    listOrder: {
      arranged: placedIds.length > 0,
      canChange: watchlist.canEdit && (!onlyOwnerCanChange || watchlist.ownerUserId === userId),
      onlyOwnerCanChange,
    },
    ownOrder: { arranged: ownIds.length > 0, canChange: isShared },
    watchlist,
  };
}

const ORDER_PATH = /^\/api\/watchlist\/(?:([^/]+)\/(own-)?place|(own-)?(order))$/;

async function readChange(
  request: NextRequest,
): Promise<{ change: OrderChange; order: ChangeableOrder } | null> {
  const { pathname } = request.nextUrl;
  const [, itemId, ownPlace, ownOrder, isOrder] = ORDER_PATH.exec(pathname) ?? [];
  const order = ownPlace || ownOrder ? 'own' : 'list';
  const isRemoval = request.method === 'DELETE';

  if (itemId) {
    return {
      change: isRemoval
        ? { itemId, kind: 'unplace' }
        : { afterItemId: (await request.json()).afterItemId, itemId, kind: 'place' },
      order,
    };
  }

  if (!isOrder) return null;

  return {
    change: isRemoval ? { kind: 'clear' } : { itemIds: (await request.json()).itemIds, kind: 'place-last' },
    order,
  };
}

function answerWithOrders(orders: Record<string, string[]>): NextResponse {
  const response = new NextResponse(null, { status: 204 });

  response.cookies.set(
    E2E_LIST_ORDERS_COOKIE, JSON.stringify(orders), createAccessTokenCookieOptions(E2E_COOKIE_MAX_AGE_SECONDS),
  );

  return response;
}

async function answerOwnerChoice(request: NextRequest, watchlistId: string): Promise<NextResponse> {
  const { onlyOwnerCanChange } = await request.json();
  const orders = readE2EListOrders(request.cookies);
  const others = (orders[ONLY_OWNER_KEY] ?? []).filter((id) => id !== watchlistId);

  return answerWithOrders({
    ...orders, [ONLY_OWNER_KEY]: onlyOwnerCanChange ? [...others, watchlistId] : others,
  });
}

/** Answers for a list's orders in browser tests, which keep them in a cookie. */
export async function answerE2EListOrder(
  request: NextRequest,
  watchlistId: string,
): Promise<NextResponse> {
  const watchlist = findE2EWatchlist(request.cookies, watchlistId);

  if (!watchlist) return apiError('Watchlist not found.', 404);

  const userId = readE2EUser(request.cookies).id;
  const isOwner = watchlist.ownerUserId === userId;

  if (request.method === 'GET') {
    return NextResponse.json(toListToPlaceIn(
      readE2EWatchlistDetail(request.cookies, watchlist, userId), readE2EWatchedMovies(request.cookies),
    ));
  }

  if (request.method === 'PATCH') {
    return isOwner && watchlist.kind === 'shared'
      ? answerOwnerChoice(request, watchlistId) : apiError('Watchlist access denied.', 403);
  }

  const requested = await readChange(request);

  if (!requested) return apiError('Watchlist not found.', 404);

  const { change, order } = requested;

  if (order === 'own' ? watchlist.kind !== 'shared' : !watchlist.canEdit) {
    return apiError('Watchlist access denied.', 403);
  }

  if (order === 'list' && !isOwner && isOnlyOwner(request.cookies, watchlistId)) {
    return handleDomainError(new WatchlistOrderOwnerOnlyError());
  }

  const key = order === 'own' ? ownOrderKey(watchlistId, userId) : watchlistId;
  const itemIds = readE2EWatchlistItemsForWatchlist(request.cookies, watchlistId)
    .map((item) => item.id);
  const { [key]: _previous, ...others } = readE2EListOrders(request.cookies);
  const placedIds = changePlacedIds(readPlacedIds(request.cookies, watchlistId, key), change, itemIds);

  return answerWithOrders(placedIds.length > 0 ? { ...others, [key]: placedIds } : others);
}
