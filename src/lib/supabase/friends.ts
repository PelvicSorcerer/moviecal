import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import {
  FriendsError,
  accessDenied,
  alreadyInCircle,
  tooManyCircles,
  type FriendsRepository,
  type JoinedCircle,
  type OwnCircle,
} from '../friends';
import { WatchlistDataError } from '../watchlist';
import { loadTheaterFacts } from './area-checks';
import { retryWhenBusy } from './retry-busy';
import type { ServerSupabaseClient } from './server';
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
      return alreadyInCircle();
    case 'MC002':
      return new FriendsError('circle_full', 'This friends circle is full.');
    case 'MC006':
      return tooManyCircles();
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
  /** The circles' names and people. The first of these is in charge, as in the database. */
  async function readCircles(circleIds: string[]) {
    const [circles, members] = await Promise.all([
      run(adminClient.from('friend_circles').select('id, name').in('id', circleIds)),
      run(adminClient.from('friend_circle_members').select('id, circle_id, display_name, joined_at')
        .in('circle_id', circleIds).order('joined_at').order('id')),
    ]);

    return circles.map(({ id, name }) => ({
      id,
      members: members.filter((row) => row.circle_id === id).map((row) => ({
        id: row.id, joinedAt: row.joined_at, name: row.display_name,
      })),
      name,
    }));
  }

  /** In the order they joined them, by the rule of `current_friend_circle_ids()`. */
  async function listOwnCircles(userId: string): Promise<OwnCircle[]> {
    const places = await run(adminClient.from('friend_circle_members').select('id, circle_id')
      .eq('user_id', userId).order('joined_at').order('id'));
    const circles = places.length > 0
      ? await readCircles(places.map((place) => place.circle_id))
      : [];

    return places.flatMap((place) => {
      const circle = circles.find(({ id }) => id === place.circle_id);

      // They may have left or been removed between the two reads.
      return circle?.members.some(({ id }) => id === place.id)
        ? [{ ...circle, ownMemberId: place.id }]
        : [];
    });
  }

  const toJoinedCircle = (
    [row]: Array<{ circle_id: string; joined: boolean }>,
  ): JoinedCircle | null => (row ? { circleId: row.circle_id, joined: row.joined } : null);

  const liveLinks = () => adminClient.from('friend_circle_invite_links').select('circle_id')
    .is('revoked_at', null).gt('expires_at', new Date().toISOString());

  return {
    async createAnotherCircle(name, memberName) {
      return run(userClient.rpc('create_another_friend_circle', {
        circle_name: name, member_name: memberName,
      }));
    },

    async createCircle(name, memberName) {
      return run(userClient.rpc('create_friend_circle', {
        circle_name: name, member_name: memberName,
      }));
    },

    async findCircleByInviteHash(tokenHash) {
      const link = await run(liveLinks().eq('token_hash', tokenHash).maybeSingle());
      const [circle] = link ? await readCircles([link.circle_id]) : [];

      // A circle whose last person just left is gone.
      return circle && circle.members.length > 0
        ? { id: circle.id, memberNames: circle.members.map(({ name }) => name), name: circle.name }
        : null;
    },

    async getOwnCircle(userId) {
      return (await listOwnCircles(userId))[0] ?? null;
    },

    async hasLiveInviteLink(circleId) {
      return (await run(liveLinks().eq('circle_id', circleId))).length > 0;
    },

    async joinAnotherCircle(tokenHash, memberName) {
      return toJoinedCircle(await run(userClient.rpc('join_another_friend_circle', {
        invite_token_hash: tokenHash, member_name: memberName,
      })));
    },

    async joinCircle(tokenHash, memberName) {
      return toJoinedCircle(await run(userClient.rpc('join_friend_circle', {
        invite_token_hash: tokenHash, member_name: memberName,
      })));
    },

    async leaveCircle(circleId) {
      const { error } = await userClient.rpc('leave_named_friend_circle', {
        target_circle_id: circleId,
      });

      // Refused only when they are not in it, or not any more.
      if (error && error.code !== '42501') {
        throw toFriendsError(error);
      }
    },

    async listCountableLists(userId, circleId) {
      const [lists, countedIds] = await Promise.all([
        createSupabaseWatchlistRepository({ adminClient, userClient }).listWatchlistsForUser(userId),
        run(userClient.rpc('named_friend_circle_counted_list_ids', { target_circle_id: circleId })),
      ]);

      return lists.filter(({ kind }) => kind === 'shared')
        .map(({ id, name }) => ({ counts: countedIds.includes(id), id, name }));
    },

    listOwnCircles,

    async listMovies(movieIds) {
      const batches: number[][] = [];

      for (let start = 0; start < movieIds.length; start += MOVIE_ID_BATCH_SIZE) {
        batches.push(movieIds.slice(start, start + MOVIE_ID_BATCH_SIZE));
      }

      const rows = await Promise.all(batches.map((batch) => run(adminClient.from('movies')
        .select('id, tmdb_id, title, release_date, raw_json, updated_at').in('id', batch))));

      const theaterFacts = await loadTheaterFacts({ adminClient, userClient });

      return rows.flat().map((row) => ({ ...assertWatchlistMovieRow(row), ...theaterFacts }));
    },

    async listSharedMovies(movieId) {
      const shared = () => userClient.rpc('all_friend_circles_shared_movies');
      const rows: Awaited<ReturnType<typeof readPage>> = [];
      const readPage = (start: number) => run(movieId === undefined
        ? shared().order('circle_id').order('movie_id')
          .range(start, start + SHARED_MOVIE_PAGE_SIZE - 1)
        : shared().eq('movie_id', movieId));
      let page;

      do {
        page = await readPage(rows.length);
        rows.push(...page);
      } while (page.length === SHARED_MOVIE_PAGE_SIZE);

      return rows.map((row) => ({
        alreadyKnown: row.already_known,
        circleId: row.circle_id,
        memberIds: row.member_ids,
        movieId: row.movie_id,
      }));
    },

    async removeMember(circleId, memberId) {
      await run(userClient.rpc('remove_named_friend_circle_member', {
        target_circle_id: circleId, target_member_id: memberId,
      }));
    },

    async renameCircle(circleId, name) {
      await run(adminClient.from('friend_circles').update({ name }).eq('id', circleId));
    },

    async renameMember(memberId, name) {
      const renamed = await run(adminClient.from('friend_circle_members')
        .update({ display_name: name }).eq('id', memberId).select('id'));

      if (renamed.length === 0) {
        throw accessDenied();
      }
    },

    async rotateInviteLink(circleId, tokenHash) {
      return run(userClient.rpc('rotate_named_friend_circle_invite_link', {
        new_token_hash: tokenHash, target_circle_id: circleId,
      }));
    },

    async setListCounts(circleId, watchlistId, counts) {
      const { error } = await retryWhenBusy(() =>
        userClient.rpc('set_named_friend_circle_list_counts', {
          counts, target_circle_id: circleId, target_watchlist_id: watchlistId,
        }));

      if (error && error.code !== '42501') {
        throw toFriendsError(error);
      }

      return !error;
    },
  };
}
