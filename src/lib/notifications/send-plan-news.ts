import { planNewsText, type PlanNews } from '../friends/plan-news';
import { forgetGonePhone, listPhonesOfMembers, type MemberPhone } from '../supabase/push-devices';
import { createServerSupabaseServiceRoleClient } from '../supabase/server';
import { zonedTimeToDate } from '../time-zones';
import { getProviderToken, sendPushes, type PushAnswer } from './apple-push';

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

/** Whether Apple says this phone can't be reached any more. Never for a problem with our key. */
function isGone({ reason, status, timestamp }: PushAnswer, { confirmedAt }: MemberPhone): boolean {
  if (status === 410) {
    // The app may have confirmed the phone after Apple lost sight of it.
    return timestamp === null || Date.parse(confirmedAt) <= timestamp;
  }

  return status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic');
}

/** One line for each kind of refusal, with Apple's reason and nothing about a phone. */
function logRefusals(answers: Array<PushAnswer | null>): void {
  const counts = new Map<string, number>();

  for (const answer of answers) {
    if (answer && answer.status !== 200) {
      const what = `${answer.status} ${answer.reason ?? 'without a reason'}`;
      counts.set(what, (counts.get(what) ?? 0) + 1);
    }
  }

  for (const [answer, phones] of counts) {
    if (answer.startsWith('403')) {
      console.error('Apple refused the push key. No phone was forgotten.', { answer, phones });
    } else {
      console.warn('Apple refused a notification.', { answer, phones });
    }
  }
}

/**
 * Tells people about a plan on all their phones. Best effort: it never throws and
 * never tries again. People are looked up now, so someone who has left gets nothing.
 */
export async function sendPlanNews(news: PlanNews): Promise<void> {
  try {
    const providerToken = getProviderToken();

    if (!providerToken) {
      return;
    }

    const adminClient = createServerSupabaseServiceRoleClient();
    const phones = await listPhonesOfMembers(
      adminClient, news.recipients.map(({ memberId }) => memberId),
    );

    if (phones.length === 0) {
      return;
    }

    const going = new Set(news.recipients.filter(({ isGoing }) => isGoing)
      .map(({ memberId }) => memberId));
    const answers = await sendPushes(
      phones.map(({ memberId, token }) => ({
        deviceToken: token, payload: payloadOf(news, going.has(memberId)),
      })),
      { collapseId: news.planId, expiresAt: expiryOf(news), providerToken },
    );
    logRefusals(answers);
    await Promise.all(phones.map((phone, index) => {
      const answer = answers[index];

      return answer && isGone(answer, phone) ? forgetGonePhone(adminClient, phone) : null;
    }));
  } catch (error) {
    // The errors that reach this hold no device token: see push-devices.ts.
    console.error('Could not send notifications about a movie plan.', error);
  }
}
