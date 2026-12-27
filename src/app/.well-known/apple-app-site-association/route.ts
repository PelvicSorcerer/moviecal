export const dynamic = 'force-static';

/** Apple's team ID, then the app's bundle ID. */
const IOS_APP_ID = '6KP4VA8F3S.com.pelvicsorcerer.moviecal';

/**
 * Tells iOS which of the site's links open the app instead: shared-list and
 * friends circle invites only. Apple fetches it from every address the app
 * names, takes no redirect, and may keep a copy for a day or more.
 */
export function GET(): Response {
  return Response.json({
    applinks: {
      details: [
        {
          appIDs: [IOS_APP_ID],
          components: [{ '/': '/watchlist/invite/?*' }, { '/': '/friends/join/?*' }],
        },
      ],
    },
  });
}
