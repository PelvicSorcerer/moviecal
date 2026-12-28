import type { FriendsRepository } from '../friends';
import { FriendsError, planNotFound } from '../friends/errors';
import type { FriendPlansRepository, StoredPlan } from '../friends/plan-types';

/** Movie plans for a browser test, by the rules of the database functions. */
export function createE2EPlans(
  state: { plans?: StoredPlan[] },
  friends: FriendsRepository,
  actorId: string,
): FriendPlansRepository {
  const see = async (planId: string) => {
    const circle = await friends.getOwnCircle(actorId);
    const plan = state.plans?.find(({ id }) => id === planId);

    if (!circle || !plan) return null;

    const members = circle.members.map(({ id }) => id);
    const manager = members.includes(plan.startedBy ?? '') ? plan.startedBy : members[0];
    const me = plan.people.find(({ memberId }) => memberId === circle.ownMemberId);
    const isManager = manager === circle.ownMemberId;

    return me || isManager ? { isManager, me, plan } : null;
  };
  const use = async (planId: string, toManage = false) => {
    const seen = await see(planId);

    if (!seen || (toManage && !seen.isManager)) throw planNotFound();

    return seen;
  };
  const notYet = async () => {
    throw new Error('No browser test starts a plan or adds times yet.');
  };

  return {
    addTimes: notYet,
    async answer(planId, timeIds, notThisTime) {
      const { me, plan } = await use(planId);

      if (plan.pickedTimeId) throw new FriendsError('time_picked', 'A time was already picked.');

      Object.assign(me!, {
        answer: notThisTime ? 'not_this_time' : timeIds.length > 0 ? 'times' : 'none',
        markedTimeIds: timeIds,
      });
    },
    async cancel(planId) {
      await use(planId, true);
      state.plans = state.plans?.filter(({ id }) => id !== planId);
    },
    findMovieId: notYet,
    async getPlan(planId) {
      return structuredClone((await see(planId))?.plan ?? null);
    },
    async listPlans() {
      const seen = await Promise.all((state.plans ?? []).map(({ id }) => see(id)));

      return structuredClone(seen.flatMap((each) => each?.plan ?? []));
    },
    async pick(planId, timeId) {
      const { plan } = await use(planId, true);

      if (plan.pickedTimeId === timeId) return;

      plan.pickedTimeId = timeId;
      plan.people.forEach((person) => {
        person.going = person.markedTimeIds.includes(timeId);
      });
    },
    saveLinks: notYet,
    saveMovie: notYet,
    async setGoing(planId, _timeId, isGoing) {
      (await use(planId)).me!.going = isGoing;
    },
    start: notYet,
  };
}
