import {
  INVITE_UNAVAILABLE_MESSAGE,
  createWatchlistInviteToken,
  hashWatchlistInviteToken,
  inviteTokenHashOrNull,
  mapWatchlistMovieRow,
  toUtcIsoString,
  type WatchlistMovie,
} from '../watchlist';
import { FriendsError, accessDenied, alreadyInCircle } from './errors';
import { readId } from './read-id';
import type {
  CircleAndInvite,
  CircleInvitation,
  CircleInvite,
  CirclePreview,
  CircleView,
  CountableList,
  FriendsRepository,
  FriendsWanting,
  MovieInCircles,
  OwnCircle,
  SharedMovie,
} from './types';

export { FriendsError, accessDenied, alreadyInCircle, tooManyCircles } from './errors';
export type { FriendsErrorCode } from './errors';
export type * from './types';

const CIRCLE_NAME_LENGTH = 80;
const MEMBER_NAME_LENGTH = 40;

/** Who is asking, by their checked bearer token. */
interface Actor {
  repository: FriendsRepository;
  userId: string;
}

/**
 * Tidies a name the way the database does, and refuses what it would refuse. It
 * also refuses control characters, which Postgres can't always store, and a name
 * with nothing to see in it.
 */
export function normalizeName(value: unknown, what: string, maxLength: number): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

  // Counted by code point, like char_length() in Postgres.
  if (
    [...name].length > maxLength
    || !/[^\p{C}\p{Z}]/u.test(name)
    || /[\p{Cc}\p{Cs}]/u.test(name)
  ) {
    throw new FriendsError(
      'invalid_input',
      `${what} must be 1 to ${maxLength} characters.`,
    );
  }

  return name;
}

const normalizeCircleName = (value: unknown) =>
  normalizeName(value, 'The circle’s name', CIRCLE_NAME_LENGTH);
const normalizeMemberName = (value: unknown) =>
  normalizeName(value, 'Your name', MEMBER_NAME_LENGTH);

const isInCharge = (circle: OwnCircle) => circle.members[0].id === circle.ownMemberId;

/**
 * One of the caller's circles. Null names their first one, for the Friends page and
 * for app builds that know one circle. It is never optional, so that a caller that
 * loses an id can't act on the wrong circle.
 */
type InCircle = Actor & { circleId: string | null };

/** Looks among the caller's own circles only. Everything done to a circle starts here. */
async function findOwnCircle(
  { circleId, repository, userId }: InCircle,
): Promise<OwnCircle | null> {
  if (circleId === null) {
    return repository.getOwnCircle(userId);
  }

  const id = readId(circleId);
  const circles = id === null ? [] : await repository.listOwnCircles(userId);

  return circles.find((circle) => circle.id === id) ?? null;
}

async function requireCircle(args: InCircle): Promise<OwnCircle> {
  const circle = await findOwnCircle(args);

  if (!circle) {
    throw accessDenied();
  }

  return circle;
}

async function requireCircleInCharge(args: InCircle): Promise<OwnCircle> {
  const circle = await requireCircle(args);

  if (!isInCharge(circle)) {
    throw accessDenied();
  }

  return circle;
}

const toCircleView = (circle: OwnCircle): CircleView => ({
  id: circle.id,
  isInCharge: isInCharge(circle),
  members: circle.members.map(({ id, joinedAt, name }) => ({
    id, isYou: id === circle.ownMemberId, joinedAt: toUtcIsoString(joinedAt), name,
  })),
  name: circle.name,
});

async function showCircle(args: InCircle): Promise<CircleView | null> {
  const circle = await findOwnCircle(args);

  return circle && toCircleView(circle);
}

/** The caller's first circle, or null when they are in none. */
export const getCircle = ({ repository, userId }: Actor) =>
  showCircle({ circleId: null, repository, userId });

/** Every circle the caller is in, the one they joined first at the top. */
export async function listCircles({ repository, userId }: Actor): Promise<CircleView[]> {
  return (await repository.listOwnCircles(userId)).map(toCircleView);
}

/**
 * One of the caller's circles, and whether a link they could replace is live. Only the
 * person in charge is told. A circle they aren't in is null, like one that doesn't exist.
 */
export async function getCircleAndInvite(args: InCircle): Promise<CircleAndInvite> {
  const circle = await findOwnCircle(args);

  return {
    circle: circle && toCircleView(circle),
    hasInvite: circle !== null && isInCharge(circle)
      && await args.repository.hasLiveInviteLink(circle.id),
  };
}

/** Unless `isAnother`, refuses someone who is in a circle already. */
export async function createCircle(
  args: Actor & { isAnother: boolean; memberName: unknown; name: unknown },
): Promise<CircleView | null> {
  const name = normalizeCircleName(args.name);
  const memberName = normalizeMemberName(args.memberName);
  const circleId = args.isAnother
    ? await args.repository.createAnotherCircle(name, memberName)
    : await args.repository.createCircle(name, memberName);

  return showCircle({ ...args, circleId });
}

/** Only for the person in charge. */
export async function renameCircle(args: InCircle & { name: unknown }): Promise<CircleView | null> {
  const name = normalizeCircleName(args.name);
  const circle = await requireCircleInCharge(args);
  await args.repository.renameCircle(circle.id, name);

  return showCircle({ ...args, circleId: circle.id });
}

/** Changes the caller's own name in this circle, and nobody else's. */
export async function renameOwnMember(
  args: InCircle & { name: unknown },
): Promise<CircleView | null> {
  const name = normalizeMemberName(args.name);
  const circle = await requireCircle(args);
  await args.repository.renameMember(circle.ownMemberId, name);

  return showCircle({ ...args, circleId: circle.id });
}

/** Does nothing for a circle the caller isn't in, so it is safe to repeat. */
export async function leaveCircle(args: InCircle): Promise<void> {
  const circle = await findOwnCircle(args);

  if (circle) {
    await args.repository.leaveCircle(circle.id);
  }
}

async function replaceInvite(
  { baseUrl, repository }: Actor & { baseUrl: string },
  circleId: string,
): Promise<CircleInvite> {
  const token = createWatchlistInviteToken();
  const expiresAt = await repository.rotateInviteLink(circleId, hashWatchlistInviteToken(token));

  return {
    expiresAt: toUtcIsoString(expiresAt!),
    inviteUrl: new URL(`/friends/join/${token}`, baseUrl).toString(),
  };
}

/** Replaces the circle's link, for the person in charge. */
export async function createInvite(args: InCircle & { baseUrl: string }): Promise<CircleInvite> {
  return replaceInvite(args, (await requireCircleInCharge(args)).id);
}

/** Revokes the circle's link without a new one, for the person in charge. */
export async function revokeInvite(args: InCircle): Promise<void> {
  await args.repository.rotateInviteLink((await requireCircleInCharge(args)).id, null);
}

function requireInviteHash(token: unknown): string {
  const tokenHash = typeof token === 'string' ? inviteTokenHashOrNull(token) : null;

  if (!tokenHash) {
    throw inviteUnavailable();
  }

  return tokenHash;
}

const inviteUnavailable = () =>
  new FriendsError('invite_unavailable', INVITE_UNAVAILABLE_MESSAGE);

/** What a signed-in person's link leads to, for the website's invite page. Joins nothing. */
export async function readInvite(args: Actor & { token: unknown }): Promise<CircleInvitation> {
  const tokenHash = requireInviteHash(args.token);
  const [circle, ownCircles] = await Promise.all([
    args.repository.findCircleByInviteHash(tokenHash),
    args.repository.listOwnCircles(args.userId),
  ]);

  if (!circle) {
    throw inviteUnavailable();
  }

  return {
    circle: { memberNames: circle.memberNames, name: circle.name },
    joinedCircleId: ownCircles.find(({ id }) => id === circle.id)?.id ?? null,
    ownCircleCount: ownCircles.length,
  };
}

/** What a signed-in person with the link would join, without joining. */
export async function previewInvite(args: Actor & { token: unknown }): Promise<CirclePreview> {
  const { circle, joinedCircleId } = await readInvite(args);

  return { alreadyJoined: joinedCircleId !== null, circle };
}

/** Unless `isAnother`, refuses a link to any circle but the caller's first. */
export async function joinCircle(
  args: Actor & { isAnother: boolean; memberName: unknown; token: unknown },
): Promise<{ circle: CircleView | null; joined: boolean }> {
  const memberName = normalizeMemberName(args.memberName);
  const tokenHash = requireInviteHash(args.token);
  const answer = args.isAnother
    ? await args.repository.joinAnotherCircle(tokenHash, memberName)
    : await args.repository.joinCircle(tokenHash, memberName);

  if (!answer) {
    throw inviteUnavailable();
  }

  const circle = await showCircle({ ...args, circleId: args.isAnother ? answer.circleId : null });

  // The database lets someone "join" any circle they are in. A caller that knows one
  // circle must not be shown a different one as theirs.
  if (circle && circle.id !== answer.circleId) {
    throw alreadyInCircle();
  }

  return { circle, joined: answer.joined };
}

/**
 * Takes someone out, for the person in charge. The link is replaced first, so the
 * person can't come back with it: if the removal then fails, all that is lost is
 * a link. Returns the new link, or null when there was no live link to replace.
 */
export async function removeMember(
  args: InCircle & { baseUrl: string; memberId: string },
): Promise<CircleInvite | null> {
  const circle = await requireCircleInCharge(args);
  // Swift writes a UUID in capitals.
  const memberId = args.memberId.toLowerCase();

  if (memberId === circle.ownMemberId) {
    throw new FriendsError('invalid_input', 'Leave the circle to remove yourself.');
  }

  if (!circle.members.some(({ id }) => id === memberId)) {
    throw new FriendsError('member_not_found', 'Friend not found.');
  }

  const invite = await args.repository.hasLiveInviteLink(circle.id)
    ? await replaceInvite(args, circle.id)
    : null;
  await args.repository.removeMember(circle.id, memberId);

  return invite;
}

/**
 * The caller's shared lists by name, each with whether it counts in this circle.
 * My Watchlist always counts, so it isn't one.
 */
export async function listCountableLists(args: InCircle): Promise<CountableList[]> {
  const circle = await requireCircle(args);

  return (await args.repository.listCountableLists(args.userId, circle.id))
    .map(({ counts, id, name }) => ({ counts, id, name }))
    .sort((left, right) => (
      left.name.localeCompare(right.name, 'en') || left.id.localeCompare(right.id)
    ));
}

/** Turns one shared list on or off for the caller in this circle, and for nobody else. */
export async function setListCounts(
  { counts, watchlistId, ...args }: InCircle & { counts: unknown; watchlistId: string },
): Promise<void> {
  if (typeof counts !== 'boolean') {
    throw new FriendsError('invalid_input', 'Say whether the list counts, with true or false.');
  }

  const circle = await requireCircle(args);
  const id = readId(watchlistId);

  // The same for a personal list, one they aren't on and no list at all.
  if (id === null || !await args.repository.setListCounts(circle.id, id, counts)) {
    throw new FriendsError('list_not_found', 'Shared list not found.');
  }
}

/** These movies, soonest release first and unknown dates last. */
async function readMovies(
  repository: FriendsRepository,
  movieIds: Iterable<number>,
): Promise<WatchlistMovie[]> {
  return (await repository.listMovies([...new Set(movieIds)]))
    .map(mapWatchlistMovieRow)
    .sort((left, right) => (
      (left.releaseDate ?? '9999').localeCompare(right.releaseDate ?? '9999')
      || left.id - right.id
    ));
}

/** The movies the caller shares with each of their circles, every movie once. */
export async function listMoviesByCircle(
  { repository, userId }: Actor,
): Promise<MovieInCircles[]> {
  const [circles, shared] = await Promise.all([
    repository.listOwnCircles(userId),
    repository.listSharedMovies(),
  ]);
  const movies = await readMovies(repository, shared.map(({ movieId }) => movieId));

  return movies.flatMap((movie) => {
    // In the order they joined them, and without one they left meanwhile.
    const wanting = circles.flatMap(({ id }) => shared
      .filter(({ circleId, movieId }) => circleId === id && movieId === movie.id)
      .map(({ alreadyKnown, circleId, memberIds }) => ({ alreadyKnown, circleId, memberIds })));

    return wanting.length > 0 ? [{ circles: wanting, movie }] : [];
  });
}

/** The movies the caller shares with their first circle. */
export async function listSharedMovies(actor: Actor): Promise<SharedMovie[]> {
  const [circle, movies] = await Promise.all([
    actor.repository.getOwnCircle(actor.userId),
    listMoviesByCircle(actor),
  ]);

  return movies.flatMap(({ circles, movie }) => circles
    .filter(({ circleId }) => circleId === circle?.id)
    .map(({ alreadyKnown, memberIds }) => ({ alreadyKnown, memberIds, movie })));
}

/**
 * The friends who want to see one movie too, by the same rule as
 * `listMoviesByCircle`. Undefined when the caller is in no circle.
 */
export async function listFriendsForMovie(
  args: Actor & { findMovieId: () => Promise<number | null> },
): Promise<FriendsWanting | undefined> {
  const circles = await args.repository.listOwnCircles(args.userId);

  if (circles.length === 0) {
    return undefined;
  }

  const movieId = await args.findMovieId();
  const shared = movieId === null ? [] : await args.repository.listSharedMovies(movieId);
  const wanting = circles.map(({ id, members, name }) => {
    const memberIds = shared.find(({ circleId }) => circleId === id)?.memberIds ?? [];

    return {
      friends: members.filter((member) => memberIds.includes(member.id))
        .map((member) => ({ id: member.id, name: member.name })),
      id,
      name,
    };
  });

  return {
    friendCircles: wanting.filter(({ friends }) => friends.length > 0),
    friends: wanting[0].friends,
  };
}
