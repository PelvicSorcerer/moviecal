import { FriendsError, accessDenied, planNotFound } from '../../../src/lib/friends/errors';
import type { ConfirmedPlanTime, FriendPlansRepository, StoredPlan } from '../../../src/lib/friends/plan-types';
import type { createFriendsWorld } from './friends-world';

/**
 * Movie plans in memory, following the rules of the database functions
 * (`docs/technical/data-model.md`), on top of the circles of `createFriendsWorld`.
 */
export function createPlansWorld(friends: ReturnType<typeof createFriendsWorld>) {
  const plans = new Map<string, StoredPlan>();
  const movies = new Map<number, StoredPlan['movie']>();
  let count = 0;

  const nextId = () => `00000000-0000-4000-9000-${String(++count).padStart(12, 'b')}`;

  function addTimes(plan: StoredPlan, times: ConfirmedPlanTime[]) {
    return times.map(({ links: _links, ...time }) => {
      const same = plan.times.find((other) => (
        other.theaterName.toLowerCase() === time.theaterName.toLowerCase()
        && other.startsAt === time.startsAt
        && (other.format ?? '').toLowerCase() === (time.format ?? '').toLowerCase()
      ));
      if (same) return same.id;
      if (plan.times.length === 50) throw new FriendsError('too_many_times', 'Too many.');
      const id = nextId();
      plan.times.push({ ...time, auditorium: null, bookingUrl: null, id, source: null, ticketsUrl: null });
      return id;
    });
  }

  function repositoryFor(actorId: string): FriendPlansRepository {
    const see = async (planId: string) => {
      const plan = plans.get(planId);
      const circle = (await friends.repositoryFor(actorId).listOwnCircles(actorId))
        .find(({ id }) => id === plan?.circleId);
      if (!circle || !plan) return null;
      const members = circle.members.map(({ id }) => id);
      if (!members.includes(plan.startedBy ?? '')) plan.startedBy = null;
      plan.people = plan.people.filter(({ memberId }) => members.includes(memberId));
      const me = plan.people.find(({ memberId }) => memberId === circle.ownMemberId);
      const manages = (plan.startedBy ?? members[0]) === circle.ownMemberId;
      return me || manages ? { manages, me, plan } : null;
    };
    const use = async (planId: string, toManage = false) => {
      const seen = await see(planId);
      if (!seen || (toManage && !seen.manages)) throw planNotFound();
      return seen;
    };

    return {
      async addTimes(planId, times) { return addTimes((await use(planId)).plan, times); },
      async answer(planId, timeIds, notThisTime) {
        const { me, plan } = await use(planId);
        if (plan.pickedTimeId) throw new FriendsError('time_picked', 'Picked.');
        me!.markedTimeIds = timeIds;
        me!.answer = notThisTime ? 'not_this_time' : timeIds.length ? 'times' : 'none';
      },
      async cancel(planId) { await use(planId, true); plans.delete(planId); },
      async findMovieId(tmdbId) { return movies.get(tmdbId)?.id ?? null; },
      async getPlan(planId) { return structuredClone((await see(planId))?.plan ?? null); },
      async listPlans() {
        const seen = await Promise.all([...plans.keys()].map(see));
        return structuredClone(seen.flatMap((entry) => entry?.plan ?? []));
      },
      async pick(planId, timeId) {
        const { plan } = await use(planId, true);
        if (plan.pickedTimeId === timeId) return;
        plan.pickedTimeId = timeId;
        for (const person of plan.people) person.going = person.markedTimeIds.includes(timeId);
      },
      async saveLinks(planId, links) {
        for (const time of plans.get(planId)!.times) {
          if (!time.source) Object.assign(time, links.get(time.id));
        }
      },
      async saveMovie({ releaseDate, title, tmdbId }) {
        const id = tmdbId + 1000;
        movies.set(tmdbId, { id, overview: null, posterPath: null, releaseDate, title, tmdbId });
        return { id };
      },
      async setGoing(planId, timeId, isGoing) {
        const { me, plan } = await use(planId);
        if (plan.pickedTimeId !== timeId) throw new FriendsError('picked_time_changed', 'Changed.');
        me!.going = isGoing;
      },
      async start({ id, memberIds, movieId, times }) {
        const plan = plans.get(id);
        const circles = await friends.repositoryFor(actorId).listOwnCircles(actorId);
        const circle = circles.find((each) => each.id === plan?.circleId) ?? circles
          .find(({ members }) => members.some((member) => memberIds.includes(member.id)))!;
        const own = circle.ownMemberId;
        if (plan && plan.startedBy !== own) throw accessDenied();
        if (!plan) {
          plans.set(id, {
            circleId: circle.id,
            id,
            movie: [...movies.values()].find((movie) => movie.id === movieId)!,
            people: [own, ...memberIds].map((memberId) => ({
              answer: 'none', going: null, markedTimeIds: [], memberId,
            })),
            pickedTimeId: null,
            startedBy: own,
            times: [],
          });
        }
        return addTimes(plans.get(id)!, times);
      },
    };
  }

  return { repositoryFor };
}
