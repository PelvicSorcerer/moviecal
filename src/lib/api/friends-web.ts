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
import { createServerSupabaseClient } from '../supabase/server';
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
