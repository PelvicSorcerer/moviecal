import {
  createServerSupabaseServiceRoleClient,
} from '../../../../lib/supabase/server';
import { buildCalendarFeed } from '../../../../lib/calendar-feed';
import { createCalendarFeedResponse } from '../../../../lib/calendar-feed-http';
import { isE2ECalendarTokenActive } from '../../../../lib/e2e/calendar-token-state';
import {
  E2E_USER,
  isE2ETestModeEnabled,
} from '../../../../lib/e2e/fixtures';
import { resolveCalendarTokenOwner } from '../../../../lib/calendar-tokens';
import { listCalendarShowings } from '../../../../lib/supabase/calendar-showings';
import { createSupabaseCalendarTokenRepository } from '../../../../lib/supabase/calendar-tokens';
import { createSupabaseWatchlistRepository } from '../../../../lib/supabase/watchlist';
import { listCalendarWatchlistItems } from '../../../../lib/watchlist';

function createCalendarTokenRepository() {
  const adminClient = createServerSupabaseServiceRoleClient();

  return createSupabaseCalendarTokenRepository({
    adminClient,
    userClient: adminClient,
  });
}

function createWatchlistRepository() {
  const adminClient = createServerSupabaseServiceRoleClient();

  return createSupabaseWatchlistRepository({
    adminClient,
    userClient: adminClient,
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  if (isE2ETestModeEnabled() && token.startsWith('e2e-calendar-token-')) {
    if (!isE2ECalendarTokenActive(token)) {
      return new Response('Not Found', { status: 404 });
    }

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//moviecal//EN',
      `X-WR-CALNAME:${E2E_USER.email ?? 'moviecal'} calendar`,
      'END:VCALENDAR',
    ].join('\r\n');

    return createCalendarFeedResponse(request, ics);
  }

  const repository = createCalendarTokenRepository();
  const ownerId = await resolveCalendarTokenOwner({
    repository,
    token,
  });

  if (!ownerId) {
    return new Response('Not Found', { status: 404 });
  }

  // If either can't be read, the request fails. A calendar app then keeps what it
  // has, where a shorter calendar would take events away.
  const [items, showings] = await Promise.all([
    listCalendarWatchlistItems({
      repository: createWatchlistRepository(),
      userId: ownerId,
    }),
    listCalendarShowings({
      adminClient: createServerSupabaseServiceRoleClient(),
      userId: ownerId,
    }),
  ]);

  const ics = buildCalendarFeed({
    items,
    showings,
    userId: ownerId,
  });

  return createCalendarFeedResponse(request, ics);
}
