import type { PostgrestSingleResponse } from '@supabase/supabase-js';

import {
  WatchlistAccessError,
  WatchlistInputError,
  WatchlistNotFoundError,
  WatchlistOrderChangedError,
  WatchlistOrderOwnerOnlyError,
  type ListPlace,
  type OrderTarget,
  type WatchlistRepository,
} from '../../watchlist';
import { retryWhenBusy } from '../retry-busy';
import type { ServerSupabaseClient } from '../server';
import { throwSupabaseError } from './shared';

/** Makes one call, and turns the database's refusals into the domain's. */
async function callOrderFunction<T>(
  query: () => PromiseLike<PostgrestSingleResponse<T>>,
  /** What to say for a code that means the request can't be right. */
  inputErrors: Partial<Record<string, string>> = {},
): Promise<T> {
  const { data, error } = await retryWhenBusy(query);

  if (!error) {
    return data;
  }

  const inputError = inputErrors[error.code];

  if (inputError) {
    throw new WatchlistInputError(inputError);
  }

  switch (error.code) {
    case '42501':
      throw new WatchlistAccessError('Watchlist access denied.');
    case 'MC011':
      throw new WatchlistNotFoundError('Watchlist item not found.');
    case 'MC012':
      throw new WatchlistOrderChangedError();
    default:
      throwSupabaseError(error);
  }
}

/** The same functions, for the list's own order and for the person's. */
const FUNCTIONS = {
  list: {
    clear: 'clear_list_order',
    place: 'place_watchlist_item',
    placeLast: 'place_watchlist_items_last',
    unplace: 'unplace_watchlist_item',
  },
  own: {
    clear: 'clear_own_list_order',
    place: 'place_own_watchlist_item',
    placeLast: 'place_own_watchlist_items_last',
    unplace: 'unplace_own_watchlist_item',
  },
} as const;

/**
 * The list's own order, the person's, and everyone's. Only the signed-in person's client is used: the database
 * functions go by who that is, and refuse the service role.
 */
export function createListOrderAggregate({ userClient }: { userClient: ServerSupabaseClient }) {
  async function isListOrderOwnerOnly(watchlistId: string): Promise<boolean> {
    // Row level security shows the row only to the people on the list.
    const { data, error } = await userClient
      .from('watchlists')
      .select('only_owner_orders')
      .eq('id', watchlistId)
      .maybeSingle();

    if (error) {
      throwSupabaseError(error);
    }

    return data?.only_owner_orders ?? false;
  }

  /** The database refuses alike whatever the reason, so this looks up whether it is the owner's choice. */
  async function changeOrder<T>(
    { order, watchlistId }: OrderTarget,
    query: () => PromiseLike<PostgrestSingleResponse<T>>,
  ): Promise<T> {
    try {
      return await callOrderFunction(query);
    } catch (error) {
      if (order === 'list' && error instanceof WatchlistAccessError && await isListOrderOwnerOnly(watchlistId)) {
        throw new WatchlistOrderOwnerOnlyError();
      }

      throw error;
    }
  }

  return {
    isListOrderOwnerOnly,

    async setListOrderOwnerOnly(args: { onlyOwner: boolean; watchlistId: string }): Promise<void> {
      await callOrderFunction(() => userClient.rpc('set_only_owner_orders', {
        only_owner: args.onlyOwner,
        target_watchlist_id: args.watchlistId,
      }), { 22023: 'Only a shared list has this choice.' });
    },

    async canChangeListOrder(watchlistId: string): Promise<boolean> {
      const { data, error } = await userClient.rpc('can_change_list_order', {
        target_watchlist_id: watchlistId,
      });

      if (error) {
        throwSupabaseError(error);
      }

      return data;
    },

    async isListArranged(watchlistId: string): Promise<boolean> {
      const { data, error } = await userClient
        .from('watchlist_items')
        .select('id')
        .eq('watchlist_id', watchlistId)
        .not('position', 'is', null)
        .limit(1);

      if (error) {
        throwSupabaseError(error);
      }

      return data.length > 0;
    },

    async listOwnPlaces(userId: string, watchlistId: string): Promise<Record<string, ListPlace>> {
      // Row level security gives nobody another person's rows. The filter only says so here too.
      const { data, error } = await userClient
        .from('watchlist_own_places')
        .select('item_id, position, placed_at, placed_roughly')
        .eq('user_id', userId)
        .eq('watchlist_id', watchlistId)
        .order('position');

      if (error) {
        throwSupabaseError(error);
      }

      return Object.fromEntries(data.map((row) => [row.item_id, {
        placedAt: row.placed_at, position: row.position, roughly: row.placed_roughly,
      }]));
    },

    async readEveryonesOrder(
      watchlistId: string,
    ): ReturnType<WatchlistRepository['readEveryonesOrder']> {
      const everyones = await callOrderFunction(() => userClient.rpc('read_everyones_list_order', {
        target_watchlist_id: watchlistId,
      }));

      return everyones && {
        itemIds: everyones.item_ids,
        orderCount: everyones.order_count,
        peopleCount: everyones.people_count,
      };
    },

    async placeItemInListOrder(args: OrderTarget & {
      afterItemId: string | null;
      itemId: string;
      roughly: boolean;
    }): Promise<void> {
      await changeOrder(args, () => userClient.rpc(FUNCTIONS[args.order].place, {
        after_item_id: args.afterItemId,
        roughly: args.roughly,
        target_item_id: args.itemId,
        target_watchlist_id: args.watchlistId,
      }));
    },

    async placeItemsLastInListOrder(args: OrderTarget & { itemIds: string[] }): Promise<number> {
      return changeOrder(args, () => userClient.rpc(FUNCTIONS[args.order].placeLast, {
        target_item_ids: args.itemIds,
        target_watchlist_id: args.watchlistId,
      }));
    },

    async unplaceItemInListOrder(args: OrderTarget & { itemId: string }): Promise<void> {
      await changeOrder(args, () => userClient.rpc(FUNCTIONS[args.order].unplace, {
        target_item_id: args.itemId,
        target_watchlist_id: args.watchlistId,
      }));
    },

    async clearListOrder(args: OrderTarget): Promise<void> {
      await changeOrder(args, () => userClient.rpc(FUNCTIONS[args.order].clear, {
        target_watchlist_id: args.watchlistId,
      }));
    },
  };
}
