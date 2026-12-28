import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import { FriendsError, accessDenied, type FriendsRepository } from '../friends';
import { WatchlistDataError } from '../watchlist';
import { retryWhenBusy } from './retry-busy';
import type { ServerSupabaseClient } from './server';
import { loadTheaterCheck } from './theater-checks';
import { createSupabaseWatchlistRepository } from './watchlist';
import { assertWatchlistMovieRow } from './watchlist/items';

/** Ids per request, so a long list cannot outgrow the URL or the row limit. */
const MOVIE_ID_BATCH_SIZE = 200;
/** Rows per request, the most the database API returns at once. */
const SHARED_MOVIE_PAGE_SIZE = 1000;

/**
 * The database's refusals (`docs/technical/data-model.md`). Errors here are never
 * logged: they can contain an invite link's hash or a person's name.
 */
function toFriendsError(error: PostgrestError): Error {
  switch (error.code) {
    case '42501':
      return accessDenied();
    case '22023':
      return new FriendsError('invalid_input', 'That request is not valid.');
    case 'MC001':
      return new FriendsError('already_in_circle', 'You are already in a friends circle.');
    case 'MC002':
      return new FriendsError('circle_full', 'This friends circle is full.');
    case '55P03':
    case '40P01':
      return new FriendsError('try_again', 'Something is changing right now. Try again.');
    default:
      return new WatchlistDataError('Supabase request failed.');
  }
}

async function run<T>(query: PromiseLike<PostgrestSingleResponse<T>>): Promise<T> {
  const { data, error } = await query;

  if (error) {
    throw toFriendsError(error);
  }

  return data;
}

export function createSupabaseFriendsRepository({ adminClient, userClient }: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}): FriendsRepository {
  /** The circle's name and people. The first one is in charge, as in the database. */
  async function readCircle(circleId: string) {
    const [circle, members] = await Promise.all([
      run(adminClient.from('friend_circles').select('name').eq('id', circleId).maybeSingle()),
      run(adminClient.from('friend_circle_members').select('id, display_name, joined_at')
        .eq('circle_id', circleId).order('joined_at').order('id')),
    ]);

    return circle && {
      id: circleId,
      members: members.map((row) => ({
        id: row.id, joinedAt: row.joined_at, name: row.display_name,
      })),
      name: circle.name,
    };
  }

  const liveLinks = () => adminClient.from('friend_circle_invite_links').select('circle_id')
    .is('revoked_at', null).gt('expires_at', new Date().toISOString());

  return {
    async createCircle(name, memberName) {
      await run(userClient.rpc('create_friend_circle', {
        circle_name: name, member_name: memberName,
      }));
    },

    async findCircleByInviteHash(tokenHash) {
      const link = await run(liveLinks().eq('token_hash', tokenHash).maybeSingle());
      const circle = link && await readCircle(link.circle_id);

      // A circle whose last person just left is gone.
      return circle && circle.members.length > 0
        ? { id: circle.id, memberNames: circle.members.map(({ name }) => name), name: circle.name }
        : null;
    },

    async getOwnCircle(userId) {
      const own = await run(adminClient.from('friend_circle_members').select('id, circle_id')
        .eq('user_id', userId).maybeSingle());
      const circle = own && await readCircle(own.circle_id);

      // They may have left or been removed between the two reads.
      return circle && circle.members.some(({ id }) => id === own.id)
        ? { ...circle, ownMemberId: own.id }
        : null;
    },

    async hasLiveInviteLink(circleId) {
      return (await run(liveLinks().eq('circle_id', circleId))).length > 0;
    },

    async joinCircle(tokenHash, memberName) {
      const [row] = await run(userClient.rpc('join_friend_circle', {
        invite_token_hash: tokenHash, member_name: memberName,
      }));

      return row ? row.joined : null;
    },

    async leaveCircle() {
      await run(userClient.rpc('leave_friend_circle'));
    },

    async listCountableLists(userId) {
      const [lists, countedIds] = await Promise.all([
        createSupabaseWatchlistRepository({ adminClient, userClient }).listWatchlistsForUser(userId),
        run(userClient.rpc('current_friend_circle_counted_list_ids')),
      ]);

      return lists.filter(({ kind }) => kind === 'shared')
        .map(({ id, name }) => ({ counts: countedIds.includes(id), id, name }));
    },

    async listMovies(movieIds) {
      const batches: number[][] = [];

      for (let start = 0; start < movieIds.length; start += MOVIE_ID_BATCH_SIZE) {
        batches.push(movieIds.slice(start, start + MOVIE_ID_BATCH_SIZE));
      }

      const rows = await Promise.all(batches.map((batch) => run(adminClient.from('movies')
        .select('id, tmdb_id, title, release_date, raw_json, updated_at').in('id', batch))));

      const theaterCheck = await loadTheaterCheck(adminClient);

      return rows.flat().map((row) => ({ ...assertWatchlistMovieRow(row), theater_check: theaterCheck }));
    },

    async listSharedMovies(movieId) {
      const shared = () => userClient.rpc('friend_circle_shared_movies');
      const rows: Awaited<ReturnType<typeof readPage>> = [];
      const readPage = (start: number) => run(movieId === undefined
        ? shared().order('movie_id').range(start, start + SHARED_MOVIE_PAGE_SIZE - 1)
        : shared().eq('movie_id', movieId));
      let page;

      do {
        page = await readPage(rows.length);
        rows.push(...page);
      } while (page.length === SHARED_MOVIE_PAGE_SIZE);

      return rows.map((row) => ({
        alreadyKnown: row.already_known, memberIds: row.member_ids, movieId: row.movie_id,
      }));
    },

    async removeMember(memberId) {
      await run(userClient.rpc('remove_friend_circle_member', { target_member_id: memberId }));
    },

    async renameCircle(circleId, name) {
      await run(adminClient.from('friend_circles').update({ name }).eq('id', circleId));
    },

    async renameMember(userId, name) {
      const renamed = await run(adminClient.from('friend_circle_members')
        .update({ display_name: name }).eq('user_id', userId).select('id'));

      if (renamed.length === 0) {
        throw accessDenied();
      }
    },

    async rotateInviteLink(tokenHash) {
      return run(userClient.rpc('rotate_friend_circle_invite_link', { new_token_hash: tokenHash }));
    },

    async setListCounts(watchlistId, counts) {
      const { error } = await retryWhenBusy(() => userClient.rpc('set_friend_circle_list_counts', {
        counts, target_watchlist_id: watchlistId,
      }));

      if (error && error.code !== '42501') {
        throw toFriendsError(error);
      }

      return !error;
    },
  };
}
