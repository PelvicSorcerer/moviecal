import {
  INVITE_UNAVAILABLE_MESSAGE,
  createWatchlistInviteToken,
  hashWatchlistInviteToken,
  inviteTokenHashOrNull,
  mapWatchlistMovieRow,
  toUtcIsoString,
} from '../watchlist';
import { FriendsError, accessDenied } from './errors';
import { readId } from './read-id';
import type {
  CircleAndInvite,
  CircleInvite,
  CirclePreview,
  CircleView,
  CountableList,
  FriendsRepository,
  OwnCircle,
  SharedMovie,
} from './types';

export { FriendsError, accessDenied } from './errors';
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

async function requireCircleInCharge({ repository, userId }: Actor): Promise<OwnCircle> {
  const circle = await repository.getOwnCircle(userId);

  if (!circle || !isInCharge(circle)) {
    throw accessDenied();
  }

  return circle;
}

const toCircleView = (circle: OwnCircle): CircleView => ({
  isInCharge: isInCharge(circle),
  members: circle.members.map(({ id, joinedAt, name }) => ({
    id, isYou: id === circle.ownMemberId, joinedAt: toUtcIsoString(joinedAt), name,
  })),
  name: circle.name,
});

/** The caller's circle, or null when they are in none. */
export async function getCircle({ repository, userId }: Actor): Promise<CircleView | null> {
  const circle = await repository.getOwnCircle(userId);

  return circle && toCircleView(circle);
}

/** The caller's circle, and whether a link they could replace is live. Only the person in charge is told. */
export async function getCircleAndInvite({ repository, userId }: Actor): Promise<CircleAndInvite> {
  const circle = await repository.getOwnCircle(userId);

  return {
    circle: circle && toCircleView(circle),
    hasInvite: circle !== null && isInCharge(circle)
      && await repository.hasLiveInviteLink(circle.id),
  };
}

export async function createCircle(
  args: Actor & { memberName: unknown; name: unknown },
): Promise<CircleView | null> {
  await args.repository.createCircle(
    normalizeCircleName(args.name),
    normalizeMemberName(args.memberName),
  );

  return getCircle(args);
}

/** Only for the person in charge. */
export async function renameCircle(args: Actor & { name: unknown }): Promise<CircleView | null> {
  const name = normalizeCircleName(args.name);
  const circle = await requireCircleInCharge(args);
  await args.repository.renameCircle(circle.id, name);

  return getCircle(args);
}

/** Changes the caller's own name, and nobody else's. */
export async function renameOwnMember(
  args: Actor & { name: unknown },
): Promise<CircleView | null> {
  await args.repository.renameMember(args.userId, normalizeMemberName(args.name));

  return getCircle(args);
}

/** Replaces the circle's link. The database refuses anyone not in charge. */
export async function createInvite(args: {
  baseUrl: string;
  repository: FriendsRepository;
}): Promise<CircleInvite> {
  const token = createWatchlistInviteToken();
  const expiresAt = await args.repository.rotateInviteLink(hashWatchlistInviteToken(token));

  return {
    expiresAt: toUtcIsoString(expiresAt!),
    inviteUrl: new URL(`/friends/join/${token}`, args.baseUrl).toString(),
  };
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

/** What a signed-in person with the link would join, without joining. */
export async function previewInvite(args: Actor & { token: unknown }): Promise<CirclePreview> {
  const tokenHash = requireInviteHash(args.token);
  const [circle, ownCircle] = await Promise.all([
    args.repository.findCircleByInviteHash(tokenHash),
    args.repository.getOwnCircle(args.userId),
  ]);

  if (!circle) {
    throw inviteUnavailable();
  }

  return {
    alreadyJoined: ownCircle?.id === circle.id,
    circle: { memberNames: circle.memberNames, name: circle.name },
  };
}

export async function joinCircle(
  args: Actor & { memberName: unknown; token: unknown },
): Promise<{ circle: CircleView | null; joined: boolean }> {
  const memberName = normalizeMemberName(args.memberName);
  const joined = await args.repository.joinCircle(requireInviteHash(args.token), memberName);

  if (joined === null) {
    throw inviteUnavailable();
  }

  return { circle: await getCircle(args), joined };
}

/**
 * Takes someone out, for the person in charge. The link is replaced first, so the
 * person can't come back with it: if the removal then fails, all that is lost is
 * a link. Returns the new link, or null when there was no live link to replace.
 */
export async function removeMember(
  args: Actor & { baseUrl: string; memberId: string },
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
    ? await createInvite(args)
    : null;
  await args.repository.removeMember(memberId);

  return invite;
}

/** The caller's shared lists by name. My Watchlist always counts, so it isn't one. */
export async function listCountableLists(
  { repository, userId }: Actor,
): Promise<CountableList[]> {
  if (!await repository.getOwnCircle(userId)) {
    throw accessDenied();
  }

  return (await repository.listCountableLists(userId))
    .map(({ counts, id, name }) => ({ counts, id, name }))
    .sort((left, right) => (
      left.name.localeCompare(right.name, 'en') || left.id.localeCompare(right.id)
    ));
}

/** Turns one shared list on or off for the caller, and for nobody else. */
export async function setListCounts(
  { counts, repository, userId, watchlistId }: Actor & { counts: unknown; watchlistId: string },
): Promise<void> {
  if (typeof counts !== 'boolean') {
    throw new FriendsError('invalid_input', 'Say whether the list counts, with true or false.');
  }

  const id = readId(watchlistId);

  if (id !== null && await repository.setListCounts(id, counts)) {
    return;
  }

  // The database gives one refusal for everything, so look for the circle. The
  // answer is the same for a personal list, one they aren't on and no list at all.
  throw await repository.getOwnCircle(userId)
    ? new FriendsError('list_not_found', 'Shared list not found.')
    : accessDenied();
}

/** The movies the caller shares with their circle, soonest release first. */
export async function listSharedMovies(repository: FriendsRepository): Promise<SharedMovie[]> {
  const shared = await repository.listSharedMovies();
  const rows = await repository.listMovies(shared.map(({ movieId }) => movieId));
  const movies = new Map(rows.map((row) => [row.id, mapWatchlistMovieRow(row)]));

  return shared
    .flatMap(({ alreadyKnown, memberIds, movieId }) => {
      const movie = movies.get(movieId);

      return movie ? [{ alreadyKnown, memberIds, movie }] : [];
    })
    .sort((left, right) => (
      (left.movie.releaseDate ?? '9999').localeCompare(right.movie.releaseDate ?? '9999')
      || left.movie.id - right.movie.id
    ));
}

/**
 * The friends who want to see one movie too, by the same rule as
 * `listSharedMovies`. Undefined when the caller is in no circle.
 */
export async function listFriendsForMovie(
  args: Actor & { findMovieId: () => Promise<number | null> },
): Promise<Array<{ id: string; name: string }> | undefined> {
  const circle = await args.repository.getOwnCircle(args.userId);

  if (!circle) {
    return undefined;
  }

  const movieId = await args.findMovieId();
  const [shared] = movieId === null ? [] : await args.repository.listSharedMovies(movieId);

  return circle.members
    .filter(({ id }) => shared?.memberIds.includes(id))
    .map(({ id, name }) => ({ id, name }));
}
