import { NextResponse } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { createSupabaseWatchlistRepository } from '../supabase/watchlist';
import {
  clearListOrder,
  getListToPlaceIn,
  placeItemInListOrder,
  placeItemsLastInListOrder,
  setListOrderOwnerOnly,
  unplaceItemInListOrder,
  type ChangeableOrder,
  type WatchlistRepository,
} from '../watchlist';
import { withHiddenUnauthorizedAccess } from './member-access';
import { apiError, handleDomainError } from './response';

export type ListOrderOperation = (
  repository: WatchlistRepository,
  request: Request,
) => Promise<NextResponse>;

/** The fields of a JSON body, none of them checked. An unreadable body has none. */
async function readBodyFields(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);

  return typeof body === 'object' && body !== null ? { ...body } : {};
}

const noContent = () => new NextResponse(null, { status: 204 });

/** For the website, which places a movie from its search page. The app reads the whole list. */
export const readListToPlaceIn = (watchlistId: string, actorUserId: string): ListOrderOperation =>
  async (repository) => NextResponse.json(await getListToPlaceIn({ actorUserId, repository, watchlistId }));

export const placeItem = (order: ChangeableOrder, watchlistId: string, itemId: string): ListOrderOperation =>
  async (repository, request) => {
    const { afterItemId, roughly } = await readBodyFields(request);
    await placeItemInListOrder({ afterItemId, itemId, order, repository, roughly, watchlistId });

    return noContent();
  };

export const unplaceItem = (order: ChangeableOrder, watchlistId: string, itemId: string): ListOrderOperation =>
  async (repository) => {
    await unplaceItemInListOrder({ itemId, order, repository, watchlistId });

    return noContent();
  };

export const placeItemsLast = (order: ChangeableOrder, watchlistId: string): ListOrderOperation =>
  async (repository, request) => {
    const { itemIds } = await readBodyFields(request);
    const placedCount = await placeItemsLastInListOrder({ itemIds, order, repository, watchlistId });

    return NextResponse.json({ placedCount });
  };

export const clearOrder = (order: ChangeableOrder, watchlistId: string): ListOrderOperation =>
  async (repository) => {
    await clearListOrder({ order, repository, watchlistId });

    return noContent();
  };

/** Sets whether only the owner can change the list's own order. */
export const chooseWhoCanChange = (watchlistId: string): ListOrderOperation =>
  async (repository, request) => {
    const { onlyOwnerCanChange } = await readBodyFields(request);
    await setListOrderOwnerOnly({ onlyOwnerCanChange, repository, watchlistId });

    return noContent();
  };

/**
 * Runs an operation as one person and answers its refusals. Someone who isn't on the
 * list gets the same 404 as for a list that doesn't exist. `userId` must be who
 * `createUserClient` signs in as, checked by the caller.
 */
export async function answerListOrder(args: {
  createUserClient: () => ServerSupabaseClient;
  operation: ListOrderOperation;
  request: Request;
  userId: string;
  watchlistId: string;
}): Promise<NextResponse> {
  try {
    const repository = createSupabaseWatchlistRepository({
      adminClient: createServerSupabaseServiceRoleClient(),
      userClient: args.createUserClient(),
    });

    return await withHiddenUnauthorizedAccess({
      actorUserId: args.userId,
      operation: () => args.operation(repository, args.request),
      repository,
      watchlistId: args.watchlistId,
    });
  } catch (error) {
    return handleDomainError(error);
  }
}

/** Runs an operation for the person the bearer token belongs to. Cookies don't count. */
export async function withListOrderActor(
  request: Request,
  watchlistId: string,
  operation: ListOrderOperation,
): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  return answerListOrder({
    createUserClient: () => identity.userClient,
    operation,
    request,
    userId: identity.user.id,
    watchlistId,
  });
}
