import type { FriendsActor } from '../api/friends';
import { createAccessTokenCookieOptions, type CookieValueReader } from '../auth/cookies';
import {
  accessDenied,
  alreadyInCircle,
  tooManyCircles,
  type FriendsRepository,
  type OwnCircle,
} from '../friends';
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
  const placeIn = ({ members }: E2ECircle, userId: string) =>
    members.find((member) => member.userId === userId);
  /** The one they joined first is their first. */
  const circlesOf = (userId: string) => state.circles
    .filter((circle) => placeIn(circle, userId))
    .sort((left, right) => placeIn(left, userId)!.joinedAt
      .localeCompare(placeIn(right, userId)!.joinedAt));
  const toOwnCircle = (userId: string) => (circle: E2ECircle): OwnCircle => ({
    id: circle.id,
    members: circle.members,
    name: circle.name,
    ownMemberId: placeIn(circle, userId)!.id,
  });
  const placeIdIn = (circleId: string, userId: string) => circlesOf(userId)
    .map(toOwnCircle(userId)).find(({ id }) => id === circleId)?.ownMemberId;
  const newMember = (name: string) => ({
    id: crypto.randomUUID(), joinedAt: new Date().toISOString(), name, userId: actorId,
  });
  const drop = (circle: E2ECircle, isGone: (member: E2ECircle['members'][number]) => boolean) => {
    circle.members = circle.members.filter((member) => !isGone(member));
    state.circles = state.circles.filter(({ members }) => members.length > 0);
  };
  const requireCircleInCharge = (circleId: string) => {
    const circle = circlesOf(actorId).find(({ id }) => id === circleId);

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
  const requirePlace = (mostCircles: 1 | 10) => {
    if (circlesOf(actorId).length >= mostCircles) {
      throw mostCircles === 1 ? alreadyInCircle() : tooManyCircles();
    }
  };
  const createWithin = (mostCircles: 1 | 10) => async (name: string, memberName: string) => {
    requirePlace(mostCircles);
    const id = crypto.randomUUID();
    state.circles.push({ id, invite: null, members: [newMember(memberName)], name });

    return id;
  };
  const joinWithin = (mostCircles: 1 | 10) => async (tokenHash: string, memberName: string) => {
    const circle = state.circles
      .find((each) => isLive(each) && each.invite?.tokenHash === tokenHash);

    if (!circle) return null;
    if (placeIn(circle, actorId)) return { circleId: circle.id, joined: false };

    requirePlace(mostCircles);
    circle.members.push(newMember(memberName));

    return { circleId: circle.id, joined: true };
  };

  return {
    createAnotherCircle: createWithin(10),
    createCircle: createWithin(1),
    async findCircleByInviteHash(tokenHash) {
      const circle = state.circles
        .find((each) => isLive(each) && each.invite?.tokenHash === tokenHash);

      return circle
        ? { id: circle.id, memberNames: circle.members.map(({ name }) => name), name: circle.name }
        : null;
    },
    async getOwnCircle(userId) {
      return circlesOf(userId).map(toOwnCircle(userId))[0] ?? null;
    },
    async hasLiveInviteLink(circleId) {
      return state.circles.some((circle) => circle.id === circleId && isLive(circle));
    },
    joinAnotherCircle: joinWithin(10),
    joinCircle: joinWithin(1),
    async leaveCircle(circleId) {
      const circle = circlesOf(actorId).find(({ id }) => id === circleId);

      if (circle) drop(circle, ({ userId }) => userId === actorId);
    },
    async listCountableLists(userId, circleId) {
      const memberId = placeIdIn(circleId, userId);

      return readE2EWatchlists(reader).filter(({ kind }) => kind === 'shared').map(({ id, name }) => ({
        counts: (state.counted ?? [])
          .some((choice) => choice.memberId === memberId && choice.watchlistId === id),
        id,
        name,
      }));
    },
    async listOwnCircles(userId) {
      return circlesOf(userId).map(toOwnCircle(userId));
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
      const ids = new Set(Object.values(readE2EWatchlistItemsByWatchlist(reader)).flat()
        .map(({ movie }) => movie.id).filter((id) => movieId === undefined || id === movieId));

      return circlesOf(actorId).flatMap((circle) => [...ids].flatMap((id) => {
        const me = placeIn(circle, actorId)!;
        const mine = listsWanting(me, id);
        const friends = circle.members
          .filter((each) => each !== me && listsWanting(each, id).length > 0);

        return mine.length > 0 && friends.length > 0 ? [{
          alreadyKnown: friends
            .every((friend) => listsWanting(friend, id).some((listId) => mine.includes(listId))),
          circleId: circle.id,
          memberIds: friends.map((friend) => friend.id),
          movieId: id,
        }] : [];
      }));
    },
    async removeMember(circleId, memberId) {
      drop(requireCircleInCharge(circleId), ({ id }) => id === memberId);
    },
    async renameCircle(circleId, name) {
      const circle = state.circles.find(({ id }) => id === circleId);

      if (circle) circle.name = name;
    },
    async renameMember(memberId, name) {
      const member = state.circles.flatMap(({ members }) => members)
        .find(({ id }) => id === memberId);

      if (!member) throw accessDenied();
      member.name = name;
    },
    async rotateInviteLink(circleId, tokenHash) {
      const circle = requireCircleInCharge(circleId);
      circle.invite = tokenHash === null
        ? null
        : { expiresAt: new Date(Date.now() + INVITE_LIFETIME_MS).toISOString(), tokenHash };

      return circle.invite?.expiresAt ?? null;
    },
    async setListCounts(circleId, watchlistId, counts) {
      const memberId = placeIdIn(circleId, actorId);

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
