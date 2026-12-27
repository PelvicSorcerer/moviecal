import {
  FriendsError,
  accessDenied,
  type FriendsRepository,
} from '../../../src/lib/friends';
import type { WatchlistMovieRow } from '../../../src/lib/watchlist';

interface Member { circleId: string; id: string; joinedAt: string; name: string; userId: string }

/**
 * Friends circles in memory, following the rules of the database functions
 * (`docs/technical/data-model.md`), for as many people as a test needs.
 */
export function createFriendsWorld(movies: WatchlistMovieRow[] = []) {
  const circles = new Map<string, string>();
  const links: Array<{ circleId: string; expiresAt: number; hash: string; revoked: boolean }> = [];
  const wants = new Map<string, number[]>();
  let members: Member[] = [];
  let count = 0;

  const nextId = () => `00000000-0000-4000-8000-${String(++count).padStart(12, 'a')}`;
  const own = (userId: string) => members.find((member) => member.userId === userId);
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

  /** What the repository does when this person calls it. */
  function repositoryFor(actorId: string): FriendsRepository {
    const requireCircleInCharge = () => {
      const circleId = own(actorId)?.circleId;
      if (!circleId || peopleIn(circleId)[0].userId !== actorId) throw accessDenied();
      return circleId;
    };
    const refuseSecondCircle = () => {
      if (own(actorId)) throw new FriendsError('already_in_circle', 'You are already in a friends circle.');
    };

    return {
      async createCircle(name, memberName) {
        refuseSecondCircle();
        const id = nextId();
        circles.set(id, name);
        add(id, actorId, memberName);
      },
      async findCircleByInviteHash(tokenHash) {
        const id = links.find((link) => link.hash === tokenHash && isLive(link))?.circleId;
        return id && peopleIn(id).length
          ? { id, memberNames: peopleIn(id).map(({ name }) => name), name: circles.get(id)! }
          : null;
      },
      async getOwnCircle(userId) {
        const me = own(userId);
        return me ? {
          id: me.circleId,
          // The user id is here on purpose: a test must see it if an answer passes it on.
          members: peopleIn(me.circleId),
          name: circles.get(me.circleId)!,
          ownMemberId: me.id,
        } : null;
      },
      async hasLiveInviteLink(circleId) {
        return links.some((link) => link.circleId === circleId && isLive(link));
      },
      async joinCircle(tokenHash, memberName) {
        const link = links.find(({ hash }) => hash === tokenHash);
        if (!link || !isLive(link) || !peopleIn(link.circleId).length) return null;
        if (own(actorId)?.circleId === link.circleId) return false;
        refuseSecondCircle();
        if (peopleIn(link.circleId).length >= 20) {
          throw new FriendsError('circle_full', 'This friends circle is full.');
        }
        add(link.circleId, actorId, memberName);
        return true;
      },
      async leaveCircle() { drop(own(actorId)?.id); },
      async listMovies(ids) { return movies.filter(({ id }) => ids.includes(id)); },
      async listSharedMovies(movieId) {
        const friends = peopleIn(own(actorId)?.circleId).filter(({ userId }) => userId !== actorId);
        return (own(actorId) ? wants.get(actorId) ?? [] : [])
          .filter((id) => movieId === undefined || id === movieId)
          .map((id) => ({
            memberIds: friends.filter(({ userId }) => wants.get(userId)?.includes(id))
              .map((friend) => friend.id),
            movieId: id,
          }))
          .filter(({ memberIds }) => memberIds.length > 0);
      },
      async removeMember(memberId) {
        const circleId = requireCircleInCharge();
        if (peopleIn(circleId).some(({ id }) => id === memberId)) drop(memberId);
      },
      async renameCircle(circleId, name) { circles.set(circleId, name); },
      async renameMember(userId, name) {
        const me = own(userId);
        if (!me) throw accessDenied();
        me.name = name;
      },
      async rotateInviteLink(hash) {
        const circleId = requireCircleInCharge();
        for (const link of links) if (link.circleId === circleId) link.revoked = true;
        if (hash === null) return null;
        const expiresAt = Date.now() + 7 * 86_400_000;
        links.push({ circleId, expiresAt, hash, revoked: false });
        return new Date(expiresAt).toISOString();
      },
    };
  }

  return {
    expireLinks() { for (const link of links) link.expiresAt = Date.now() - 1; },
    memberIdOf: (userId: string) => own(userId)!.id,
    repositoryFor,
    /** The ids of the unwatched movies on someone's My Watchlist. */
    setWants(userId: string, movieIds: number[]) { wants.set(userId, movieIds); },
  };
}
