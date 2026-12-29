import { NextResponse, type NextRequest } from 'next/server';

import { createAccessTokenCookieOptions, type CookieValueReader } from '../auth/cookies';
import { apiError } from '../api/response';
import { changePlacedIds, type OrderChange } from '../watchlist/arrange';
import {
  E2E_COOKIE_MAX_AGE_SECONDS,
  E2E_LIST_ORDERS_COOKIE,
  findE2EWatchlist,
  isE2ETestModeEnabled,
  readE2EWatchlistItemsForWatchlist,
} from './fixtures';

/** The placed items of each arranged list, in order. */
export function readE2EListOrders(reader: CookieValueReader): Record<string, string[]> {
  const rawValue = isE2ETestModeEnabled() ? reader.get(E2E_LIST_ORDERS_COOKIE)?.value : undefined;

  try {
    return rawValue ? (JSON.parse(rawValue) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

export function readE2EListOrder(reader: CookieValueReader, watchlistId: string): string[] {
  const itemIds = readE2EWatchlistItemsForWatchlist(reader, watchlistId).map((item) => item.id);

  return (readE2EListOrders(reader)[watchlistId] ?? []).filter((id) => itemIds.includes(id));
}

async function readChange(request: NextRequest): Promise<OrderChange | null> {
  const { pathname } = request.nextUrl;
  const itemId = /^\/api\/watchlist\/([^/]+)\/place$/.exec(pathname)?.[1];
  const isRemoval = request.method === 'DELETE';

  if (itemId) {
    return isRemoval
      ? { itemId, kind: 'unplace' }
      : { afterItemId: (await request.json()).afterItemId, itemId, kind: 'place' };
  }

  if (pathname !== '/api/watchlist/order' || request.method === 'PATCH') return null;

  return isRemoval ? { kind: 'clear' } : { itemIds: (await request.json()).itemIds, kind: 'place-last' };
}

/** Answers for a list's own order in browser tests, which keep it in a cookie. */
export async function answerE2EListOrder(
  request: NextRequest,
  watchlistId: string,
): Promise<NextResponse> {
  const watchlist = findE2EWatchlist(request.cookies, watchlistId);
  const change = await readChange(request);

  if (!watchlist || !change) return apiError('Watchlist not found.', 404);
  if (!watchlist.canEdit) return apiError('Watchlist access denied.', 403);

  const itemIds = readE2EWatchlistItemsForWatchlist(request.cookies, watchlistId)
    .map((item) => item.id);
  const { [watchlistId]: _previous, ...others } = readE2EListOrders(request.cookies);
  const placedIds = changePlacedIds(readE2EListOrder(request.cookies, watchlistId), change, itemIds);
  const response = new NextResponse(null, { status: 204 });

  response.cookies.set(
    E2E_LIST_ORDERS_COOKIE,
    JSON.stringify(placedIds.length > 0 ? { ...others, [watchlistId]: placedIds } : others),
    createAccessTokenCookieOptions(E2E_COOKIE_MAX_AGE_SECONDS),
  );

  return response;
}
