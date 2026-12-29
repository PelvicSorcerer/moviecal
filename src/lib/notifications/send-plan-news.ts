import { planNewsText, type PlanNews } from '../friends/plan-news';
import { listPhonesOfMembers } from '../supabase/push-devices';
import { zonedTimeToDate } from '../time-zones';
import { deliver } from './deliver';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A day from now, or when the time in the notification starts if that is sooner. */
function expiryOf({ time }: PlanNews): Date {
  const aDayAhead = Date.now() + DAY_MS;

  return new Date(time
    ? Math.min(aDayAhead, zonedTimeToDate(time.startsAt, time.timeZone).getTime()) : aDayAhead);
}

/** What the app reads. Documented in `docs/api/v1-contract.md`. */
function payloadOf(news: PlanNews, isGoing: boolean): object {
  return {
    aps: { alert: planNewsText(news, isGoing), category: 'movie-plan', sound: 'default' },
    kind: news.kind,
    planId: news.planId,
  };
}

/**
 * Tells people about a plan on all their phones. Best effort: it never throws and
 * never tries again. People are looked up now, so someone who has left gets nothing.
 */
export async function sendPlanNews(news: PlanNews): Promise<void> {
  await deliver('a movie plan', async (adminClient) => ({
    collapseId: news.planId,
    expiresAt: expiryOf(news),
    payloadFor: ({ memberId }) => payloadOf(news, news.recipients.some((person) =>
      person.memberId === memberId && person.isGoing)),
    phones: await listPhonesOfMembers(
      adminClient, news.recipients.map((person) => person.memberId),
    ),
  }));
}
