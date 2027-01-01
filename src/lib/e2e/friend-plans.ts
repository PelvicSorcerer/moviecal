import type { FriendsRepository } from '../friends';
import { FriendsError, planNotFound } from '../friends/errors';
import type { ConfirmedPlanTime, FriendPlansRepository, StoredPlan } from '../friends/plan-types';
import { mapWatchlistMovieRow } from '../watchlist';

/** Movie plans for a browser test, by the rules of the database functions. */
export function createE2EPlans(
  state: { plans?: StoredPlan[] },
  friends: FriendsRepository,
  actorId: string,
): FriendPlansRepository {
  const see = async (planId: string) => {
    const plan = state.plans?.find(({ id }) => id === planId);
    const circle = (await friends.listOwnCircles(actorId)).find(({ id }) => id === plan?.circleId);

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
  /** The same theater, time and format is one time, whoever adds it. */
  const offer = (plan: StoredPlan, times: ConfirmedPlanTime[]) => times.map(({ links: _links, ...time }) => {
    const keyOf = ({ format, startsAt, theaterName }: typeof time) =>
      `${startsAt} ${theaterName} ${format}`.toLowerCase();
    const same = plan.times.find((other) => keyOf(other) === keyOf(time));

    if (same) return same.id;

    const id = crypto.randomUUID();
    plan.times.push({ ...time, auditorium: null, bookingUrl: null, id, source: null, ticketsUrl: null });

    return id;
  });

  return {
    async addTimes(planId, times) {
      return offer((await use(planId)).plan, times);
    },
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
    // A browser test's movies have the same id in both places.
    async findMovieId(tmdbId) {
      return tmdbId;
    },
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
    async saveLinks(planId, links) {
      state.plans?.find(({ id }) => id === planId)?.times.forEach((time) => {
        if (!time.source) Object.assign(time, links.get(time.id));
      });
    },
    async saveMovie({ tmdbId }) {
      return { id: tmdbId };
    },
    async setGoing(planId, _timeId, isGoing) {
      (await use(planId)).me!.going = isGoing;
    },
    async start({ id, memberIds, movieId, times }) {
      const [row] = await friends.listMovies([movieId]);
      const circle = (await friends.listOwnCircles(actorId))
        .find(({ members }) => members.some((member) => memberIds.includes(member.id)))!;
      const me = circle.ownMemberId;
      state.plans ??= [];

      if (!state.plans.some((plan) => plan.id === id)) {
        state.plans.push({
          circleId: circle.id,
          id,
          movie: mapWatchlistMovieRow(row),
          people: [me, ...memberIds].map((memberId) => ({
            answer: 'none', going: null, markedTimeIds: [], memberId,
          })),
          pickedTimeId: null,
          startedBy: me,
          times: [],
        });
      }

      return offer((await use(id)).plan, times);
    },
  };
}
