import { accessDenied } from '../../../src/lib/friends';
import type { FriendPlansRepository, NewPlanTime, StoredPlan } from '../../../src/lib/friends/plan-types';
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

  function addTimes(plan: StoredPlan, times: NewPlanTime[]) {
    for (const time of times) {
      const isSame = (other: NewPlanTime) => other.startsAt === time.startsAt
        && other.theaterName.toLowerCase() === time.theaterName.toLowerCase()
        && (other.format ?? '').toLowerCase() === (time.format ?? '').toLowerCase();
      if (!plan.times.some(isSame)) {
        plan.times.push({ ...time, bookingUrl: null, id: nextId(), source: null, ticketsUrl: null });
      }
    }
  }

  function repositoryFor(actorId: string): FriendPlansRepository {
    const see = async (planId: string) => {
      const circle = await friends.repositoryFor(actorId).getOwnCircle(actorId);
      const plan = plans.get(planId);
      if (!circle || !plan) return null;
      const members = circle.members.map(({ id }) => id);
      if (!members.includes(plan.startedBy ?? '')) plan.startedBy = null;
      plan.people = plan.people.filter(({ memberId }) => members.includes(memberId));
      const me = plan.people.find(({ memberId }) => memberId === circle.ownMemberId);
      const manages = (plan.startedBy ?? members[0]) === circle.ownMemberId;
      return me || manages ? plan : null;
    };

    return {
      async findMovieId(tmdbId) { return movies.get(tmdbId)?.id ?? null; },
      async getPlan(planId) { return structuredClone(await see(planId)); },
      async listPlans() {
        const seen = await Promise.all([...plans.keys()].map(see));
        return structuredClone(seen.flatMap((plan) => plan ?? []));
      },
      async saveMovie({ releaseDate, title, tmdbId }) {
        const id = tmdbId + 1000;
        movies.set(tmdbId, { id, overview: null, posterPath: null, releaseDate, title, tmdbId });
        return { id };
      },
      async start({ id, memberIds, movieId, times }) {
        const own = friends.memberIdOf(actorId);
        const plan = plans.get(id);
        if (plan && plan.startedBy !== own) throw accessDenied();
        if (!plan) {
          plans.set(id, {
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
        addTimes(plans.get(id)!, times);
      },
    };
  }

  return { plans, repositoryFor };
}
