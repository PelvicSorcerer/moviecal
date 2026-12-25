import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';

import { requireAuthenticatedPageSession } from '../../../lib/auth/session';
import {
  buildCalendarSubscriptionUrl,
  getOrCreateCalendarToken,
} from '../../../lib/calendar-tokens';
import { syncE2ECalendarToken } from '../../../lib/e2e/calendar-token-state';
import { E2E_USER } from '../../../lib/e2e/fixtures';
import { readRequestOrigin, toShareableOrigin } from '../../../lib/request-origin';
import { createSupabaseCalendarTokenRepository } from '../../../lib/supabase/calendar-tokens';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../../lib/supabase/server';
import { PageHeader } from '../../ui';
import CalendarSubscription from './subscription';

export const metadata: Metadata = {
  title: 'Calendar settings',
};

export default async function CalendarSettings() {
  const session = await requireAuthenticatedPageSession('/settings/calendar');
  const token = session.user.id === E2E_USER.id
    ? syncE2ECalendarToken(await cookies())
    : (await getOrCreateCalendarToken({
        repository: createSupabaseCalendarTokenRepository({
          adminClient: createServerSupabaseServiceRoleClient(),
          userClient: createServerSupabaseClient(session.accessToken),
        }),
        userId: session.user.id,
      })).token;
  const subscriptionUrl = buildCalendarSubscriptionUrl(
    toShareableOrigin(readRequestOrigin(await headers())),
    token,
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Calendar"
        description="See release dates for the movies on your lists in your own calendar app."
      />
      <CalendarSubscription key={subscriptionUrl} subscriptionUrl={subscriptionUrl} />
    </div>
  );
}
