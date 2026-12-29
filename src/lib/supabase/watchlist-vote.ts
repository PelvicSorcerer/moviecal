import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import { WatchlistDataError } from '../watchlist';
import { listNotFound, tryAgain } from '../watchlist-vote/errors';
import type { VoteRepository } from '../watchlist-vote/types';
import { retryWhenBusy } from './retry-busy';
import type { ServerSupabaseClient } from './server';
import { createSupabaseWatchlistRepository } from './watchlist';
import { assertWatchlistMovieRow } from './watchlist/items';

/** Ids per request, so a long list cannot outgrow the URL or the row limit. */
const MOVIE_ID_BATCH_SIZE = 200;

/** The refusals in `docs/technical/data-model.md`. Never logged: they are about votes. */
function toVoteError(error: PostgrestError): Error {
  switch (error.code) {
    case '42501':
      return listNotFound();
    // What was sent has been checked, so a person or a movie went just now.
    case '22023':
    case '55P03':
    case '40P01':
      return tryAgain();
    default:
      return new WatchlistDataError('Supabase request failed.');
  }
}

async function run<T>(
  query: () => PromiseLike<PostgrestSingleResponse<T>>,
): Promise<T> {
  const { data, error } = await retryWhenBusy(query);

  if (error) {
    throw toVoteError(error);
  }

  return data;
}

/**
 * Everything about a vote goes through `userClient`, so the database decides what the
 * person may see. `adminClient` is for the list's movies and who has watched them.
 */
export function createSupabaseVoteRepository(clients: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}): VoteRepository {
  const { adminClient, userClient } = clients;

  return {
    async listItems(listId) {
      return createSupabaseWatchlistRepository(clients).listItemsForWatchlist(listId);
    },

    async listMovies(movieIds) {
      if (movieIds.length === 0) return [];

      const rows = await run(() => adminClient.from('movies')
        .select('id, tmdb_id, title, release_date, raw_json, updated_at').in('id', movieIds));

      return rows.map(assertWatchlistMovieRow);
    },

    async listPeople(listId) {
      const people = await run(() => userClient.rpc('shared_list_people', { target_watchlist_id: listId }));

      return people.map((person) => ({
        id: person.membership_id, isYou: person.is_you, name: person.display_name,
      }));
    },

    async listWatchedMovieIds(listId, memberIds, movieIds) {
      const members = await run(() => adminClient.from('watchlist_memberships').select('user_id')
        .eq('watchlist_id', listId).in('id', memberIds).not('accepted_at', 'is', null));
      const batches = Array.from(
        { length: Math.ceil(movieIds.length / MOVIE_ID_BATCH_SIZE) },
        (_, index) => movieIds.slice(index * MOVIE_ID_BATCH_SIZE, (index + 1) * MOVIE_ID_BATCH_SIZE),
      );
      const watched = await Promise.all(members.flatMap(({ user_id: userId }) => batches.map((batch) =>
        run(() => adminClient.from('watched_movies').select('movie_id')
          .eq('user_id', userId).in('movie_id', batch)))));

      return new Set(watched.flat().map((row) => row.movie_id));
    },

    async readPick(listId) {
      const [pick] = await run(() =>
        userClient.rpc('read_watchlist_pick', { target_watchlist_id: listId }));

      return pick
        ? { movieId: pick.movie_id, pickedAt: pick.picked_at, pickedBy: pick.picked_by_membership_id }
        : null;
    },

    async setName(listId, name) {
      await run(() => userClient.rpc('set_watchlist_member_name', {
        member_name: name, target_watchlist_id: listId,
      }));
    },

    async setPick(listId, movieId) {
      await run(() => userClient.rpc('set_watchlist_pick', {
        target_movie_id: movieId, target_watchlist_id: listId,
      }));
    },
  };
}
