import type { FriendsActor } from '../api/friends';
import { createAccessTokenCookieOptions, type CookieValueReader } from '../auth/cookies';
import { FriendsError, accessDenied, type FriendsRepository } from '../friends';
import type { StoredPlan } from '../friends/plan-types';
import type { WatchlistMovieRow } from '../watchlist';
import {
  E2E_COOKIE_MAX_AGE_SECONDS,
  E2E_FRIENDS_COOKIE,
  getE2EMovieFixture,
  getE2EPersonalWatchlistId,
  isE2ETestModeEnabled,
  readE2EWatchedByUser,
  readE2EWatchlistItemsByWatchlist,
  readE2EWatchlists,
} from './fixtures';
import { createE2EPlans } from './friend-plans';

interface E2ECircle {
  id: string;
  invite: { expiresAt: string; tokenHash: string } | null;
  /** Longest in the circle first. */
  members: Array<{ id: string; joinedAt: string; name: string; userId: string }>;
  name: string;
}

/** Everything about friends that a browser test keeps in its cookie. */
export interface E2EFriendsState {
  circles: E2ECircle[];
  /** The shared lists that people chose to count. Everyone here is on them. */
  counted?: Array<{ memberId: string; watchlistId: string }>;
  plans?: StoredPlan[];
}

const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

function readE2EFriends(reader: CookieValueReader): E2EFriendsState {
  const value = isE2ETestModeEnabled() ? reader.get(E2E_FRIENDS_COOKIE)?.value : undefined;

  try {
    return value ? (JSON.parse(value) as E2EFriendsState) : { circles: [] };
  } catch {
    return { circles: [] };
  }
}

const isLive = ({ invite }: E2ECircle) => invite !== null && Date.parse(invite.expiresAt) > Date.now();

/** Changes `state` by the rules of the database functions (`docs/technical/data-model.md`). */
function createRepository(
  state: E2EFriendsState,
  reader: CookieValueReader,
  actorId: string,
): FriendsRepository {
  const circleOf = (userId: string) => state.circles
    .find(({ members }) => members.some((member) => member.userId === userId));
  const newMember = (name: string) => ({
    id: crypto.randomUUID(), joinedAt: new Date().toISOString(), name, userId: actorId,
  });
  const drop = (circle: E2ECircle, isGone: (member: E2ECircle['members'][number]) => boolean) => {
    circle.members = circle.members.filter((member) => !isGone(member));
    state.circles = state.circles.filter(({ members }) => members.length > 0);
  };
  const requireCircleInCharge = () => {
    const circle = circleOf(actorId);

    if (circle?.members[0].userId !== actorId) {
      throw accessDenied();
    }

    return circle;
  };
  /** The lists that count for someone and have this movie, unless they watched it. */
  const listsWanting = ({ id, userId }: E2ECircle['members'][number], movieId: number) => {
    const items = readE2EWatchlistItemsByWatchlist(reader);
    const counting = (state.counted ?? []).filter(({ memberId }) => memberId === id);

    return readE2EWatchedByUser(reader)[userId]?.[movieId] ? [] : [
      getE2EPersonalWatchlistId(userId), ...counting.map(({ watchlistId }) => watchlistId),
    ].filter((listId) => items[listId]?.some(({ movie }) => movie.id === movieId));
  };
  const refuseSecondCircle = () => {
    if (circleOf(actorId)) {
      throw new FriendsError('already_in_circle', 'You are already in a friends circle.');
    }
  };

  return {
    async createCircle(name, memberName) {
      refuseSecondCircle();
      state.circles.push({
        id: crypto.randomUUID(), invite: null, members: [newMember(memberName)], name,
      });
    },
    async findCircleByInviteHash(tokenHash) {
      const circle = state.circles
        .find((each) => isLive(each) && each.invite?.tokenHash === tokenHash);

      return circle
        ? { id: circle.id, memberNames: circle.members.map(({ name }) => name), name: circle.name }
        : null;
    },
    async getOwnCircle(userId) {
      const circle = circleOf(userId);

      return circle ? {
        id: circle.id,
        members: circle.members,
        name: circle.name,
        ownMemberId: circle.members.find((member) => member.userId === userId)!.id,
      } : null;
    },
    async hasLiveInviteLink(circleId) {
      return state.circles.some((circle) => circle.id === circleId && isLive(circle));
    },
    async joinCircle(tokenHash, memberName) {
      const circle = state.circles
        .find((each) => isLive(each) && each.invite?.tokenHash === tokenHash);

      if (!circle) return null;
      if (circleOf(actorId) === circle) return false;

      refuseSecondCircle();
      circle.members.push(newMember(memberName));

      return true;
    },
    async leaveCircle() {
      const circle = circleOf(actorId);

      if (circle) drop(circle, ({ userId }) => userId === actorId);
    },
    async listCountableLists(userId) {
      const memberId = circleOf(userId)?.members.find((member) => member.userId === userId)?.id;

      return readE2EWatchlists(reader).filter(({ kind }) => kind === 'shared').map(({ id, name }) => ({
        counts: (state.counted ?? [])
          .some((choice) => choice.memberId === memberId && choice.watchlistId === id),
        id,
        name,
      }));
    },
    async listMovies(movieIds) {
      return movieIds.flatMap((id): WatchlistMovieRow[] => {
        const movie = getE2EMovieFixture(id);

        return movie ? [{
          id,
          raw_json: movie.rawJson,
          release_date: movie.releaseDate,
          title: movie.title,
          tmdb_id: id,
          updated_at: '2026-12-28T00:00:00Z',
        }] : [];
      });
    },
    async listSharedMovies(movieId) {
      const members = circleOf(actorId)?.members ?? [];
      const me = members.find(({ userId }) => userId === actorId);
      const ids = new Set(Object.values(readE2EWatchlistItemsByWatchlist(reader)).flat()
        .map(({ movie }) => movie.id).filter((id) => movieId === undefined || id === movieId));

      return [...ids].flatMap((id) => {
        const mine = me ? listsWanting(me, id) : [];
        const friends = members.filter((each) => each !== me && listsWanting(each, id).length > 0);

        return mine.length > 0 && friends.length > 0 ? [{
          alreadyKnown: friends
            .every((friend) => listsWanting(friend, id).some((listId) => mine.includes(listId))),
          memberIds: friends.map((friend) => friend.id),
          movieId: id,
        }] : [];
      });
    },
    async removeMember(memberId) {
      drop(requireCircleInCharge(), ({ id }) => id === memberId);
    },
    async renameCircle(circleId, name) {
      const circle = state.circles.find(({ id }) => id === circleId);

      if (circle) circle.name = name;
    },
    async renameMember(userId, name) {
      const member = circleOf(userId)?.members.find((each) => each.userId === userId);

      if (!member) throw accessDenied();
      member.name = name;
    },
    async rotateInviteLink(tokenHash) {
      const circle = requireCircleInCharge();
      circle.invite = tokenHash === null
        ? null
        : { expiresAt: new Date(Date.now() + INVITE_LIFETIME_MS).toISOString(), tokenHash };

      return circle.invite?.expiresAt ?? null;
    },
    async setListCounts(watchlistId, counts) {
      const memberId = circleOf(actorId)?.members.find(({ userId }) => userId === actorId)?.id;

      if (!memberId || !readE2EWatchlists(reader)
        .some(({ id, kind }) => id === watchlistId && kind === 'shared')) return false;

      state.counted = (state.counted ?? [])
        .filter((choice) => choice.memberId !== memberId || choice.watchlistId !== watchlistId);
      if (counts) state.counted.push({ memberId, watchlistId });

      return true;
    },
  };
}

/** Friends for a browser test, by the same domain code as everyone else's. */
export function createE2EFriends(reader: CookieValueReader, userId: string): {
  actor: FriendsActor;
  save: (response: { cookies: { set(...args: any[]): unknown } }) => void;
} {
  const state = readE2EFriends(reader);
  const repository = createRepository(state, reader, userId);

  return {
    actor: {
      notify: () => {},
      plans: createE2EPlans(state, repository, userId),
      repository,
      userId,
    },
    save(response) {
      response.cookies.set(
        E2E_FRIENDS_COOKIE,
        JSON.stringify(state),
        createAccessTokenCookieOptions(E2E_COOKIE_MAX_AGE_SECONDS),
      );
    },
  };
}
