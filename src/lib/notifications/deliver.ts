import { forgetGonePhone, type MemberPhone } from '../supabase/push-devices';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { getProviderToken, sendPushes, type PushAnswer } from './apple-push';

export interface Delivery {
  /** Newer news with the same id replaces older on the phone. */
  collapseId: string;
  /** Until when Apple keeps trying a phone it can't reach. */
  expiresAt: Date;
  /** What the app reads. Documented in `docs/api/v1-contract.md`. */
  payloadFor: (phone: MemberPhone) => object;
  phones: MemberPhone[];
}

/** Whether Apple says this phone can't be reached any more. Never for a problem with our key. */
function isGone({ reason, status, timestamp }: PushAnswer, { confirmedAt }: MemberPhone): boolean {
  if (status === 410) {
    // The app may have confirmed the phone after Apple lost sight of it.
    return timestamp === null || Date.parse(confirmedAt) <= timestamp;
  }

  return status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic');
}

/** Only Apple's short reasons, such as "403 InvalidProviderToken" for our key. */
function logRefusals(answers: Array<PushAnswer | null>): void {
  const refusals = answers.flatMap((answer) => (answer && answer.status !== 200
    ? [`${answer.status} ${answer.reason ?? 'without a reason'}`] : []));

  if (refusals.length > 0) {
    console.error('Apple refused some notifications.', { refusals });
  }
}

/**
 * Sends one piece of news to phones. Best effort: it never throws and never tries
 * again. `prepare` looks everything up now, and answers null when there is nothing
 * to send any more. `about` is for the log, so it names nobody.
 */
export async function deliver(
  about: string,
  prepare: (adminClient: ServerSupabaseClient) => Promise<Delivery | null>,
): Promise<void> {
  try {
    const providerToken = getProviderToken();

    if (!providerToken) {
      return;
    }

    const adminClient = createServerSupabaseServiceRoleClient();
    const delivery = await prepare(adminClient);

    if (!delivery || delivery.phones.length === 0) {
      return;
    }

    const { collapseId, expiresAt, payloadFor, phones } = delivery;
    const answers = await sendPushes(
      phones.map((phone) => ({ deviceToken: phone.token, payload: payloadFor(phone) })),
      { collapseId, expiresAt, providerToken },
    );
    logRefusals(answers);
    await Promise.all(phones.map((phone, index) => {
      const answer = answers[index];

      return answer && isGone(answer, phone) ? forgetGonePhone(adminClient, phone) : null;
    }));
  } catch (error) {
    // The errors that reach this hold no device token: see push-devices.ts.
    console.error(`Could not send notifications about ${about}.`, error);
  }
}
