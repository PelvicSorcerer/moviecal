import type { PostgrestError } from '@supabase/supabase-js';

import {
  WatchlistAccessError,
  WatchlistNotFoundError,
  WatchlistOrderChangedError,
} from '../../watchlist';
import { retryWhenBusy } from '../retry-busy';
import type { ServerSupabaseClient } from '../server';
import { throwSupabaseError } from './shared';

function throwOrderError(error: PostgrestError): never {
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

/**
 * The list's own order. Only the signed-in person's client is used: the database
 * functions go by who that is, and refuse the service role.
 */
export function createListOrderAggregate({ userClient }: { userClient: ServerSupabaseClient }) {
  return {
    async canChangeListOrder(watchlistId: string): Promise<boolean> {
      const { data, error } = await userClient.rpc('can_change_list_order', {
        target_watchlist_id: watchlistId,
      });

      if (error) {
        throwSupabaseError(error);
      }

      return data;
    },

    async placeItemInListOrder(args: {
      afterItemId: string | null;
      itemId: string;
      roughly: boolean;
      watchlistId: string;
    }): Promise<void> {
      const { error } = await retryWhenBusy(() => userClient.rpc('place_watchlist_item', {
        after_item_id: args.afterItemId,
        roughly: args.roughly,
        target_item_id: args.itemId,
        target_watchlist_id: args.watchlistId,
      }));

      if (error) {
        throwOrderError(error);
      }
    },

    async placeItemsLastInListOrder(watchlistId: string, itemIds: string[]): Promise<number> {
      const { data, error } = await retryWhenBusy(() => userClient.rpc('place_watchlist_items_last', {
        target_item_ids: itemIds,
        target_watchlist_id: watchlistId,
      }));

      if (error) {
        throwOrderError(error);
      }

      return data;
    },

    async unplaceItemInListOrder(watchlistId: string, itemId: string): Promise<void> {
      const { error } = await retryWhenBusy(() => userClient.rpc('unplace_watchlist_item', {
        target_item_id: itemId,
        target_watchlist_id: watchlistId,
      }));

      if (error) {
        throwOrderError(error);
      }
    },

    async clearListOrder(watchlistId: string): Promise<void> {
      const { error } = await retryWhenBusy(() => userClient.rpc('clear_list_order', {
        target_watchlist_id: watchlistId,
      }));

      if (error) {
        throwOrderError(error);
      }
    },
  };
}
