import type { ServerSupabaseClient } from '../server';
import type { WatchlistRepository } from '../../watchlist';
import { createInvitesAggregate } from './invites';
import { createItemsAggregate } from './items';
import { createListOrderAggregate } from './list-order';
import { createMembershipsAggregate } from './memberships';
import { createWatchedAggregate } from './watched';
import { createWatchlistsAggregate } from './watchlists';

export function createSupabaseWatchlistRepository(args: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}): WatchlistRepository {
  return {
    ...createWatchlistsAggregate(args),
    ...createItemsAggregate(args),
    ...createListOrderAggregate(args),
    ...createMembershipsAggregate(args),
    ...createInvitesAggregate(args),
    ...createWatchedAggregate(args),
  };
}
