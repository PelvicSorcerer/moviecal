import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

import type { CookieValueReader } from '../auth/cookies';
import {
  authenticateApiRequest,
  getOptionalPageSession,
  requireAuthenticatedPageSession,
} from '../auth/session';
import { hasE2EAuthenticatedSession } from '../e2e/fixtures';
import { createE2EFriends } from '../e2e/friends';
import { listFriendsForMovie } from '../friends';
import { createServerSupabaseClient, createServerSupabaseServiceRoleClient } from '../supabase/server';
import { createSupabaseWatchlistRepository } from '../supabase/watchlist';
import {
  answerFriends,
  createFriendsActor,
  type FriendsActor,
  type FriendsOperation,
} from './friends';

/** `save` keeps what a browser test's circle became. For everyone else it does nothing. */
function createWebActor(
  { accessToken, userId }: { accessToken: string; userId: string },
  reader: CookieValueReader,
): { actor: FriendsActor; save: (response: NextResponse) => void } {
  return hasE2EAuthenticatedSession(reader)
    ? createE2EFriends(reader, userId)
    : {
        actor: createFriendsActor(userId, createServerSupabaseClient(accessToken)),
        save: () => {},
      };
}

/**
 * `withFriendsActor` for the website: runs one friends endpoint for the person
 * whose session cookies came with the request. `/api/v1` never takes cookies, and
 * this never takes a bearer token.
 */
export async function withFriendsWebActor(
  request: NextRequest,
  operation: FriendsOperation,
): Promise<NextResponse> {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  let save: ((response: NextResponse) => void) | undefined;
  const response = await answerFriends(() => {
    const web = createWebActor({ ...auth, userId: auth.user.id }, request.cookies);
    save = web.save;

    return web.actor;
  }, operation);
  save?.(response);
  auth.applyAuthCookies(response);

  return response;
}

/** The same person for a page, which sends anyone signed out to sign in and back to `path`. */
export async function requireFriendsPageActor(path: string): Promise<FriendsActor> {
  const { accessToken, user } = await requireAuthenticatedPageSession(path);

  return createWebActor({ accessToken, userId: user.id }, await cookies()).actor;
}

/** The same for a page anyone can open: null for someone signed out. */
export async function getOptionalFriendsPageActor(): Promise<FriendsActor | null> {
  const session = await getOptionalPageSession();

  return session && createWebActor(
    { accessToken: session.accessToken, userId: session.user.id },
    await cookies(),
  ).actor;
}

/**
 * The friends who want to see a movie too. Empty for someone in no circle, and
 * when that can't be read, so that the movie's page works all the same.
 */
export async function listFriendsForMoviePage(
  { accessToken, user }: { accessToken: string; user: { id: string } },
  tmdbId: number,
): Promise<Array<{ id: string; name: string }>> {
  try {
    const reader = await cookies();
    const { actor } = createWebActor({ accessToken, userId: user.id }, reader);
    const findMovieId = async () => {
      // A browser test's movies have the same id in both places.
      if (hasE2EAuthenticatedSession(reader)) return tmdbId;

      const movie = await createSupabaseWatchlistRepository({
        adminClient: createServerSupabaseServiceRoleClient(),
        userClient: createServerSupabaseClient(accessToken),
      }).findMovieByTmdbId(tmdbId);

      return movie?.id ?? null;
    };

    return await listFriendsForMovie({ ...actor, findMovieId }) ?? [];
  } catch {
    console.error('[friends] Could not read who wants to see a movie.');

    return [];
  }
}
