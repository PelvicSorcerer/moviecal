import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import { FriendsError, accessDenied, type FriendsRepository } from '../friends';
import { WatchlistDataError } from '../watchlist';
import type { ServerSupabaseClient } from './server';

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
  };
}
