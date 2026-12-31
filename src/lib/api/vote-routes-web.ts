import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

import type { CookieValueReader } from '../auth/cookies';
import { authenticateApiRequest } from '../auth/session';
import { hasE2EAuthenticatedSession } from '../e2e/fixtures';
import { createE2EVotes } from '../e2e/watchlist-votes';
import { createServerSupabaseClient } from '../supabase/server';
import { VoteError, listPeople, type ListPerson, type VoteRepository } from '../watchlist-vote';
import { answerVotes, createVoteRoutes, openVotes } from './vote-routes';

interface Person {
  accessToken: string;
  userId: string;
}

/** `save` keeps what a browser test's vote became. For everyone else it does nothing. */
function openWebVotes({ accessToken, userId }: Person, reader: CookieValueReader): {
  repository: VoteRepository;
  save(response: NextResponse): void;
} {
  return hasE2EAuthenticatedSession(reader)
    ? createE2EVotes(reader, userId)
    : { repository: openVotes(createServerSupabaseClient(accessToken), userId), save() {} };
}

/**
 * For the website: the person is whoever the session cookies belong to. Never takes a
 * bearer token.
 */
export const webVoteRoutes = createVoteRoutes(async (request: NextRequest, operation) => {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  let save: ((response: NextResponse) => void) | undefined;
  const response = await answerVotes(() => {
    const votes = openWebVotes({ ...auth, userId: auth.user.id }, request.cookies);
    save = votes.save;

    return votes.repository;
  }, operation);
  save?.(response);
  auth.applyAuthCookies(response);

  return response;
});

/** Everyone on a shared list, for a page. Refuses with `list_not_found` for any other list. */
export async function listPeopleForPage(person: Person, watchlistId: string): Promise<ListPerson[]> {
  return listPeople({ repository: openWebVotes(person, await cookies()).repository, watchlistId });
}

/** Whether there is someone to vote with. No when that can't be read, so that the list opens all the same. */
export async function canVoteOnList(person: Person, watchlistId: string): Promise<boolean> {
  try {
    return (await listPeopleForPage(person, watchlistId)).length > 1;
  } catch (error) {
    if (!(error instanceof VoteError && error.code === 'list_not_found')) {
      console.error('[votes] Could not read who is on a shared list.');
    }

    return false;
  }
}
