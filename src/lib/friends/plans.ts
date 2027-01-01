import { SHOWTIMES_CREDITS, type ShowtimesSourceId } from '../showtimes/shared';
import { getMovieDetails, TMDbRequestError } from '../tmdb/client';
import { parseMovieId } from '../tmdb/movie-id';
import { FriendsError, accessDenied, planNotFound } from './errors';
import {
  answeredNews, cancelledNews, pickedNews, startedNews, type PlanNews,
} from './plan-news';
import { confirmTimes, isPast, isPlanOver, readNewTimes } from './plan-times';
import { readId } from './read-id';
import type {
  ConfirmedPlanTime,
  FriendPlansRepository,
  PlanTimeLinks,
  PlanView,
  StoredPlan,
} from './plan-types';
import type { FriendsRepository, OwnCircle } from './types';

/** Who is asking, by their checked bearer token. */
interface PlanActor {
  /** Tells others about a change that was made, after the request is answered. */
  notify: (news: PlanNews | null) => void;
  plans: FriendPlansRepository;
  repository: FriendsRepository;
  userId: string;
}

type OnePlan = PlanActor & { planId: string };

function readIds(value: unknown): Array<string | null> {
  if (!Array.isArray(value)) {
    throw new FriendsError('invalid_input', 'A list of ids is required.');
  }

  return [...new Set(value.map(readId))];
}

const timeNotFound = () => new FriendsError('time_not_found', 'That time is not in this plan.');
const notInPlan = () => new FriendsError('access_denied', 'You were not asked to this plan.');

/** Whoever started it, or the person in charge of the circle once they are gone. */
function managerOf({ startedBy }: { startedBy: string | null }, circle: OwnCircle): string {
  return (circle.members.find(({ id }) => id === startedBy) ?? circle.members[0]).id;
}

const canManage = (plan: StoredPlan, circle: OwnCircle) =>
  managerOf(plan, circle) === circle.ownMemberId;

function toView(plan: StoredPlan, circle: OwnCircle): PlanView {
  const people = circle.members.flatMap(({ id, name }) => {
    const person = plan.people.find(({ memberId }) => memberId === id);

    return person ? [{ ...person, name }] : [];
  });
  const credits = new Set(plan.times.flatMap(({ source }) =>
    SHOWTIMES_CREDITS[source as ShowtimesSourceId] ?? []));

  return {
    canManage: canManage(plan, circle),
    circle: { id: circle.id, name: circle.name },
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

/** The circle a plan is with, among the caller's. Undefined once they have left it. */
const circleOf = ({ circleId }: StoredPlan, circles: OwnCircle[]) =>
  circles.find(({ id }) => id === circleId);

/** Reads a plan for someone who may see it. The database decides who that is. */
async function requirePlan({ planId, plans, repository, userId }: OnePlan) {
  const id = readId(planId);
  const plan = id && await plans.getPlan(id);
  const circle = plan && circleOf(plan, await repository.listOwnCircles(userId));

  if (!plan || !circle) {
    throw planNotFound();
  }

  return { circle, plan };
}

/** The same, for a change that makes no sense once the plan is over. */
async function requireCurrentPlan(args: OnePlan) {
  const found = await requirePlan(args);

  if (isPlanOver(found.plan)) {
    throw new FriendsError('plan_over', 'This plan is over.');
  }

  return found;
}

function requireManager({ circle, plan }: { circle: OwnCircle; plan: StoredPlan }): void {
  if (!canManage(plan, circle)) {
    throw new FriendsError('access_denied', 'Only the person who runs this plan can do that.');
  }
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

/** The caller's current plans in all their circles, the one that comes up first at the top. */
export async function listPlans(
  { plans, repository, userId }: PlanActor,
): Promise<PlanView[]> {
  const [stored, circles] = await Promise.all([
    plans.listPlans(), repository.listOwnCircles(userId),
  ]);
  const next = ({ pickedTimeId, times }: PlanView) => (
    times.find(({ id, isPast: past }) => (pickedTimeId ? id === pickedTimeId : !past))
    ?? times[times.length - 1]
  ).startsAt;

  return stored
    .flatMap((plan) => {
      const circle = circleOf(plan, circles);

      return circle ? [toView(plan, circle)] : [];
    })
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
    if (error instanceof TMDbRequestError && error.status === 404) {
      throw new FriendsError('movie_not_found', 'Movie not found.');
    }

    throw error instanceof TMDbRequestError && error.code
      ? new FriendsError(error.code, 'Too many movies are being looked up right now.')
      : new FriendsError('movie_unavailable', 'That movie can’t be looked up right now.');
  });

  return (await plans.saveMovie(detail)).id;
}

/**
 * The functions that save times take no links, so these follow on the ids they
 * gave. If this fails, the plan is there and its times are simply without links.
 */
async function saveLinks(
  plans: FriendPlansRepository,
  planId: string,
  timeIds: string[],
  times: ConfirmedPlanTime[],
): Promise<void> {
  const links = new Map<string, PlanTimeLinks>();

  times.forEach((time, index) => {
    const id = timeIds[index];
    const first = links.get(id);

    if (time.links && !first) {
      links.set(id, time.links);
    } else if (time.links && first && time.links.auditorium !== first.auditorium) {
      // Two auditoriums at the same time are one time in a plan, so it can't say which.
      links.set(id, { ...first, auditorium: null });
    }
  });

  await plans.saveLinks(planId, links).catch(() => {
    console.error('[friends] Could not save the links of a plan’s times.');
  });
}

/**
 * Starts a plan under an id the app made up, so that sending the same request
 * again makes no second one. Everything is checked before showtimes are searched.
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

  const newTimes = readNewTimes(args.times, args.timeZone);
  const memberIds = readIds(args.memberIds);
  const circles = await repository.listOwnCircles(userId);
  // A member id belongs to one circle, so whoever is asked says which one it is.
  // Anyone who isn't in it, also from another circle of the caller's, is refused below.
  const circle = circles.find(({ members }) => members.some(({ id: memberId }) =>
    memberIds.includes(memberId))) ?? circles[0];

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
  const times = await confirmTimes(tmdbId, newTimes);
  requireNotPast(times);
  // The same request again, because its answer got lost, is no news.
  const isNew = await plans.getPlan(id) === null;
  const timeIds = await plans.start({ id, memberIds: asked, movieId, times });
  await saveLinks(plans, id, timeIds, times);
  const started = await getPlan({ ...args, planId: id });
  args.notify(isNew ? startedNews(started) : null);

  return started;
}

/** Anyone in the plan can offer more times, also after one was picked. */
export async function addPlanTimes(
  args: OnePlan & { timeZone: unknown; times: unknown },
): Promise<PlanView> {
  const newTimes = readNewTimes(args.times, args.timeZone);
  const { plan } = await requireCurrentPlan(args);
  const times = await confirmTimes(plan.movie.tmdbId, newTimes);
  requireNotPast(times);
  const timeIds = await args.plans.addTimes(plan.id, times);
  await saveLinks(args.plans, plan.id, timeIds, times);

  return getPlan(args);
}

/** Replaces the caller's whole answer. No times and not "not this time" takes it back. */
export async function answerPlan(
  args: OnePlan & { notThisTime: unknown; timeIds: unknown },
): Promise<PlanView> {
  const timeIds = readIds(args.timeIds);

  if (typeof args.notThisTime !== 'boolean' || (args.notThisTime && timeIds.length > 0)) {
    throw new FriendsError('invalid_input', 'Mark times, or say not this time.');
  }

  const { circle, plan } = await requireCurrentPlan(args);
  const me = plan.people.find(({ memberId }) => memberId === circle.ownMemberId);

  if (!me) {
    throw notInPlan();
  }

  if (plan.pickedTimeId) {
    throw new FriendsError('time_picked', 'A time has already been picked.');
  }

  const marked = plan.times.filter(({ id }) => timeIds.includes(id));

  if (marked.length !== timeIds.length) {
    throw timeNotFound();
  }

  // A mark made in time may stay, so that the rest of the answer can still change.
  requireNotPast(marked.filter(({ id }) => !me.markedTimeIds.includes(id)));
  await args.plans.answer(plan.id, marked.map(({ id }) => id), args.notThisTime);
  const answered = await getPlan(args);
  args.notify(answeredNews(toView(plan, circle), answered, managerOf(answered, circle)));

  return answered;
}

/** Picks the time, or changes it. Everyone who marked it is then going. */
export async function pickPlanTime(args: OnePlan & { timeId: unknown }): Promise<PlanView> {
  const found = await requireCurrentPlan(args);
  requireManager(found);
  const time = found.plan.times.find(({ id }) => id === readId(args.timeId));

  if (!time) {
    throw timeNotFound();
  }

  if (time.id !== found.plan.pickedTimeId) {
    requireNotPast([time]);
  }

  // Also for the time that looks picked already: it may have changed since.
  await args.plans.pick(found.plan.id, time.id);
  const picked = await getPlan(args);
  args.notify(pickedNews(toView(found.plan, found.circle), picked, time.id));

  return picked;
}

/** Drops the caller out of the picked time they saw, or joins them to it. */
export async function setPlanGoing(
  args: OnePlan & { going: unknown; timeId: unknown },
): Promise<PlanView> {
  if (typeof args.going !== 'boolean') {
    throw new FriendsError('invalid_input', 'Say whether you are going.');
  }

  const { circle, plan } = await requireCurrentPlan(args);

  if (!plan.people.some(({ memberId }) => memberId === circle.ownMemberId)) {
    throw notInPlan();
  }

  const picked = plan.times.find(({ id }) => id === plan.pickedTimeId);

  if (!picked || picked.id !== readId(args.timeId)) {
    throw pickedTimeChanged();
  }

  if (args.going) {
    requireNotPast([picked]);
  }

  await args.plans.setGoing(plan.id, picked.id, args.going);

  return getPlan(args);
}

export const pickedTimeChanged = () =>
  new FriendsError('picked_time_changed', 'That is not the picked time any more.');

export async function cancelPlan(args: OnePlan): Promise<void> {
  const found = await requirePlan(args);
  requireManager(found);
  await args.plans.cancel(found.plan.id);
  args.notify(cancelledNews(toView(found.plan, found.circle)));
}
