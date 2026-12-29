import { NextResponse } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { createSupabaseWatchlistRepository } from '../supabase/watchlist';
import {
  clearListOrder,
  placeItemInListOrder,
  placeItemsLastInListOrder,
  unplaceItemInListOrder,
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

/** What each endpoint does, the same for the app and the website. */
export const placeItem = (watchlistId: string, itemId: string): ListOrderOperation =>
  async (repository, request) => {
    const { afterItemId, roughly } = await readBodyFields(request);
    await placeItemInListOrder({ afterItemId, itemId, repository, roughly, watchlistId });

    return noContent();
  };

export const unplaceItem = (watchlistId: string, itemId: string): ListOrderOperation =>
  async (repository) => {
    await unplaceItemInListOrder({ itemId, repository, watchlistId });

    return noContent();
  };

export const placeItemsLast = (watchlistId: string): ListOrderOperation =>
  async (repository, request) => {
    const { itemIds } = await readBodyFields(request);
    const placedCount = await placeItemsLastInListOrder({ itemIds, repository, watchlistId });

    return NextResponse.json({ placedCount });
  };

export const clearOrder = (watchlistId: string): ListOrderOperation =>
  async (repository) => {
    await clearListOrder({ repository, watchlistId });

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
