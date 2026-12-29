import {
  FriendsError,
  accessDenied,
  alreadyInCircle,
  tooManyCircles,
  type FriendsRepository,
} from '../../../src/lib/friends';
import type { WatchlistMovieRow } from '../../../src/lib/watchlist';

interface SharedList { id: string; memberUserIds: string[]; movieIds: number[]; name: string }
interface Member { circleId: string; id: string; joinedAt: string; name: string; userId: string }

/**
 * Friends circles in memory, following the rules of the database functions
 * (`docs/technical/data-model.md`), for as many people as a test needs.
 */
export function createFriendsWorld(movies: WatchlistMovieRow[] = []) {
  const circles = new Map<string, string>();
  const links: Array<{ circleId: string; expiresAt: number; hash: string; revoked: boolean }> = [];
  const wants = new Map<string, number[]>();
  const lists: SharedList[] = [];
  /** Choices belong to a place in a circle, so they go with the member id. */
  const counted: Array<{ listId: string; memberId: string }> = [];
  let members: Member[] = [];
  let count = 0;

  const nextId = () => `00000000-0000-4000-8000-${String(++count).padStart(12, 'a')}`;
  /** Someone's place in a circle, or in the one they joined first. */
  const own = (userId: string, circleId?: string) => members.find((member) =>
    member.userId === userId && (circleId === undefined || member.circleId === circleId));
  const peopleIn = (circleId?: string) => members.filter((member) => member.circleId === circleId);
  const isLive = (link: typeof links[number]) => !link.revoked && link.expiresAt > Date.now();
  const add = (circleId: string, userId: string, name: string) => {
    members.push({
      circleId, id: nextId(), joinedAt: `2026-12-27T00:00:${10 + count}+00:00`, name, userId,
    });
  };
  const drop = (id?: string) => {
    members = members.filter((member) => member.id !== id);
  };

  const isCounted = (member: Member | undefined, listId: string) =>
    counted.some((choice) => choice.listId === listId && choice.memberId === member?.id);
  /** The shared lists that count for someone in one circle and have this movie. */
  const countedListsWith = (member: Member, movieId: number) => lists.filter((list) =>
    list.memberUserIds.includes(member.userId) && isCounted(member, list.id)
    && list.movieIds.includes(movieId));
  const isWanted = (member: Member, movieId: number) =>
    (wants.get(member.userId) ?? []).includes(movieId) || countedListsWith(member, movieId).length > 0;

  /** What the repository does when this person calls it. */
  function repositoryFor(actorId: string): FriendsRepository {
    const requireCircleInCharge = (circleId: string) => {
      if (peopleIn(circleId)[0]?.userId !== actorId) throw accessDenied();
    };
    const requirePlace = (mostCircles: 1 | 10) => {
      if (members.filter(({ userId }) => userId === actorId).length >= mostCircles) {
        throw mostCircles === 1 ? alreadyInCircle() : tooManyCircles();
      }
    };
    const createWithin = (mostCircles: 1 | 10) => async (name: string, memberName: string) => {
      requirePlace(mostCircles);
      const id = nextId();
      circles.set(id, name);
      add(id, actorId, memberName);
      return id;
    };
    const joinWithin = (mostCircles: 1 | 10) => async (tokenHash: string, memberName: string) => {
      const link = links.find(({ hash }) => hash === tokenHash);
      if (!link || !isLive(link) || !peopleIn(link.circleId).length) return null;
      const { circleId } = link;
      if (own(actorId, circleId)) return { circleId, joined: false };
      requirePlace(mostCircles);
      if (peopleIn(circleId).length >= 20) {
        throw new FriendsError('circle_full', 'This friends circle is full.');
      }
      add(circleId, actorId, memberName);
      return { circleId, joined: true };
    };
    const listOwnCircles = async (userId: string) => members
      .filter((member) => member.userId === userId)
      .map((me) => ({
        id: me.circleId,
        // The user id is here on purpose: a test must see it if an answer passes it on.
        members: peopleIn(me.circleId),
        name: circles.get(me.circleId)!,
        ownMemberId: me.id,
      }));

    return {
      createAnotherCircle: createWithin(10),
      createCircle: createWithin(1),
      async findCircleByInviteHash(tokenHash) {
        const id = links.find((link) => link.hash === tokenHash && isLive(link))?.circleId;
        return id && peopleIn(id).length
          ? { id, memberNames: peopleIn(id).map(({ name }) => name), name: circles.get(id)! }
          : null;
      },
      async getOwnCircle(userId) { return (await listOwnCircles(userId))[0] ?? null; },
      async hasLiveInviteLink(circleId) {
        return links.some((link) => link.circleId === circleId && isLive(link));
      },
      joinAnotherCircle: joinWithin(10),
      joinCircle: joinWithin(1),
      async leaveCircle(circleId) { drop(own(actorId, circleId)?.id); },
      listOwnCircles,
      async listCountableLists(userId, circleId) {
        return lists.filter(({ memberUserIds }) => memberUserIds.includes(userId))
          // The rest of the list is here on purpose, like the user id above.
          .map((list) => ({ ...list, counts: isCounted(own(userId, circleId), list.id) }));
      },
      async listMovies(ids) { return movies.filter(({ id }) => ids.includes(id)); },
      async listSharedMovies(movieId) {
        const everyId = new Set([...wants.values(), ...lists.map((list) => list.movieIds)].flat());
        return members.filter(({ userId }) => userId === actorId).flatMap((me) => [...everyId]
          .filter((id) => isWanted(me, id) && (movieId === undefined || id === movieId))
          .map((id) => {
            const named = peopleIn(me.circleId)
              .filter((each) => each !== me && isWanted(each, id));
            const mine = countedListsWith(me, id);
            return {
              alreadyKnown: named.every((friend) =>
                countedListsWith(friend, id).some((list) => mine.includes(list))),
              circleId: me.circleId,
              memberIds: named.map((friend) => friend.id),
              movieId: id,
            };
          })
          .filter(({ memberIds }) => memberIds.length > 0));
      },
      async removeMember(circleId, memberId) {
        requireCircleInCharge(circleId);
        if (peopleIn(circleId).some(({ id }) => id === memberId)) drop(memberId);
      },
      async renameCircle(circleId, name) { circles.set(circleId, name); },
      async renameMember(memberId, name) {
        const member = members.find(({ id }) => id === memberId);
        if (!member) throw accessDenied();
        member.name = name;
      },
      async rotateInviteLink(circleId, hash) {
        requireCircleInCharge(circleId);
        for (const link of links) if (link.circleId === circleId) link.revoked = true;
        if (hash === null) return null;
        const expiresAt = Date.now() + 7 * 86_400_000;
        links.push({ circleId, expiresAt, hash, revoked: false });
        return new Date(expiresAt).toISOString();
      },
      async setListCounts(circleId, watchlistId, counts) {
        const memberId = own(actorId, circleId)?.id;
        const list = lists.find(({ id }) => id === watchlistId);
        if (!memberId || !list?.memberUserIds.includes(actorId)) return false;
        const index = counted.findIndex((choice) =>
          choice.listId === watchlistId && choice.memberId === memberId);
        if (counts && index < 0) counted.push({ listId: watchlistId, memberId });
        if (!counts && index >= 0) counted.splice(index, 1);
        return true;
      },
    };
  }

  return {
    /** A shared list with unwatched movies on it. Returns its id. */
    addSharedList(name: string, memberUserIds: string[], movieIds: number[]) {
      const id = nextId();
      lists.push({ id, memberUserIds, movieIds, name });
      return id;
    },
    /** The id of the circle someone joined first. */
    circleIdOf: (userId: string) => own(userId)!.circleId,
    expireLinks() { for (const link of links) link.expiresAt = Date.now() - 1; },
    memberIdOf: (userId: string, circleId?: string) => own(userId, circleId)!.id,
    repositoryFor,
    /** The ids of the unwatched movies on someone's My Watchlist. */
    setWants(userId: string, movieIds: number[]) { wants.set(userId, movieIds); },
  };
}
