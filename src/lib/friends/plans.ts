import { SHOWTIMES_CREDITS, type ShowtimesSourceId } from '../showtimes/shared';
import { getMovieDetails, TMDbRequestError } from '../tmdb/client';
import { parseMovieId } from '../tmdb/movie-id';
import { FriendsError, accessDenied, planNotFound } from './errors';
import { isPast, isPlanOver, readNewTimes } from './plan-times';
import type { FriendPlansRepository, PlanView, StoredPlan } from './plan-types';
import type { FriendsRepository, OwnCircle } from './types';

/** Who is asking, by their checked bearer token. */
interface PlanActor {
  plans: FriendPlansRepository;
  repository: FriendsRepository;
  userId: string;
}

type OnePlan = PlanActor & { planId: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Swift writes a UUID in capitals. Null for anything that isn't one. */
function readId(value: unknown): string | null {
  const id = typeof value === 'string' ? value.toLowerCase() : '';

  return UUID.test(id) ? id : null;
}

function readIds(value: unknown): Array<string | null> {
  if (!Array.isArray(value)) {
    throw new FriendsError('invalid_input', 'A list of ids is required.');
  }

  return [...new Set(value.map(readId))];
}

/** Whoever started it, or the person in charge of the circle once they are gone. */
function canManage(plan: StoredPlan, circle: OwnCircle): boolean {
  const startedBy = circle.members.find(({ id }) => id === plan.startedBy);

  return (startedBy ?? circle.members[0]).id === circle.ownMemberId;
}

function toView(plan: StoredPlan, circle: OwnCircle): PlanView {
  const people = circle.members.flatMap(({ id, name }) => {
    const person = plan.people.find(({ memberId }) => memberId === id);

    return person ? [{ ...person, name }] : [];
  });
  const credits = new Set(plan.times.flatMap(({ source }) =>
    SHOWTIMES_CREDITS[source as ShowtimesSourceId] ?? []));

  return {
    canManage: canManage(plan, circle),
    credits: [...credits],
    id: plan.id,
    isOver: isPlanOver(plan),
    movie: plan.movie,
    people: people.map(({ answer, going, memberId, name }) => ({
      answer, going, id: memberId, isYou: memberId === circle.ownMemberId, name,
    })),
    pickedTimeId: plan.pickedTimeId,
    startedBy: circle.members.find(({ id }) => id === plan.startedBy)?.id ?? null,
    times: plan.times
      .map(({ source: _source, ...time }) => ({
        ...time,
        isPast: isPast(time),
        markedBy: people
          .filter(({ markedTimeIds }) => markedTimeIds.includes(time.id))
          .map(({ memberId }) => memberId),
      }))
      .sort((left, right) => (
        left.startsAt.localeCompare(right.startsAt)
        || left.theaterName.localeCompare(right.theaterName)
        || left.id.localeCompare(right.id)
      )),
  };
}

/** Reads a plan for someone who may see it. The database decides who that is. */
async function requirePlan({ planId, plans, repository, userId }: OnePlan) {
  const id = readId(planId);
  const circle = id && await repository.getOwnCircle(userId);
  const plan = circle && await plans.getPlan(id);

  if (!plan) {
    throw planNotFound();
  }

  return { circle, plan };
}

function requireNotPast(times: Array<{ startsAt: string; timeZone: string }>): void {
  if (times.some((time) => isPast(time))) {
    throw new FriendsError('time_past', 'That time has already passed.');
  }
}

export async function getPlan(args: OnePlan): Promise<PlanView> {
  const { circle, plan } = await requirePlan(args);

  return toView(plan, circle);
}

/** The caller's current plans, the one that comes up first at the top. */
export async function listPlans(
  { plans, repository, userId }: PlanActor,
): Promise<PlanView[]> {
  const circle = await repository.getOwnCircle(userId);

  if (!circle) {
    return [];
  }

  const next = ({ pickedTimeId, times }: PlanView) => (
    times.find(({ id, isPast: past }) => (pickedTimeId ? id === pickedTimeId : !past))
    ?? times[times.length - 1]
  ).startsAt;

  return (await plans.listPlans())
    .map((plan) => toView(plan, circle))
    .filter(({ isOver }) => !isOver)
    .sort((left, right) => (
      next(left).localeCompare(next(right)) || left.id.localeCompare(right.id)
    ));
}

/** A movie can be planned before anyone has it on a list. */
async function requireMovieId(plans: FriendPlansRepository, tmdbId: number): Promise<number> {
  const movieId = await plans.findMovieId(tmdbId);

  if (movieId !== null) {
    return movieId;
  }

  const detail = await getMovieDetails(tmdbId).catch((error: unknown) => {
    throw error instanceof TMDbRequestError && error.status === 404
      ? new FriendsError('movie_not_found', 'Movie not found.')
      : new FriendsError('movie_unavailable', 'That movie can’t be looked up right now.');
  });

  return (await plans.saveMovie(detail)).id;
}

/**
 * Starts a plan under an id the app made up, so that sending the same request
 * again makes no second one.
 */
export async function startPlan(args: PlanActor & {
  id: unknown;
  memberIds: unknown;
  timeZone: unknown;
  times: unknown;
  tmdbId: unknown;
}): Promise<PlanView> {
  const { plans, repository, userId } = args;
  const id = readId(args.id);
  const tmdbId = typeof args.tmdbId === 'number' ? parseMovieId(String(args.tmdbId)) : null;

  if (!id || !tmdbId) {
    throw new FriendsError('invalid_input', 'An id for the plan and a movie are required.');
  }

  const times = readNewTimes(args.times, args.timeZone);
  requireNotPast(times);
  const memberIds = readIds(args.memberIds);
  const circle = await repository.getOwnCircle(userId);

  if (!circle) {
    throw accessDenied();
  }

  const asked = circle.members.map((member) => member.id)
    .filter((memberId) => memberId !== circle.ownMemberId && memberIds.includes(memberId));

  if (memberIds.some((memberId) => !circle.members.some((member) => member.id === memberId))) {
    throw new FriendsError('member_not_found', 'Friend not found.');
  }

  if (asked.length === 0) {
    throw new FriendsError('invalid_input', 'Ask at least one friend.');
  }

  const movieId = await requireMovieId(plans, tmdbId);
  await plans.start({ id, memberIds: asked, movieId, times });

  return getPlan({ ...args, planId: id });
}
