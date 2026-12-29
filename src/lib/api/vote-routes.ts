import { NextResponse } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { FriendsError } from '../friends';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { createSupabaseVoteRepository } from '../supabase/watchlist-vote';
import {
  VoteError, chooseForOnePhone, getPick, listPeople, setOwnName, setPick, type VoteRepository,
} from '../watchlist-vote';
import { readBodyFields } from './friends';
import { apiError, handleDomainError } from './response';

type Operation = (repository: VoteRepository) => Promise<NextResponse>;
type Handler<R, P> = (request: R, context: { params: Promise<P> }) => Promise<NextResponse>;
type OnList = { watchlistId: string };

/** `userClient` must be signed in as the person the request comes from. */
export async function answerVotes(
  userClient: ServerSupabaseClient,
  operation: Operation,
): Promise<NextResponse> {
  try {
    return await operation(createSupabaseVoteRepository({
      adminClient: createServerSupabaseServiceRoleClient(), userClient,
    }));
  } catch (error) {
    // A name is checked by the rules for friends circles.
    return error instanceof VoteError || error instanceof FriendsError
      ? apiError(error.message, error.status, error.code)
      : handleDomainError(error);
  }
}

/**
 * Names, movies to vote on and tonight's pick, once for the app and once for the
 * website. `run` finds the person a request comes from, or answers it itself.
 */
export function createVoteRoutes<R extends Request>(
  run: (request: R, operation: Operation) => Promise<NextResponse>,
) {
  const route = <P extends OnList>(
    operation: (args: P & { body: Record<string, unknown>; repository: VoteRepository }) =>
      Promise<NextResponse>,
  ): Handler<R, P> => (request, { params }) => run(request, async (repository) => operation({
    ...await params, body: await readBodyFields(request), repository,
  }));

  return {
    chooseForOnePhone: route<OnList>(async ({ body: { memberIds, offered }, ...args }) =>
      NextResponse.json({ movies: await chooseForOnePhone({ ...args, memberIds, offered }) })),
    people: route<OnList>(async (args) => NextResponse.json({ people: await listPeople(args) })),
    pick: route<OnList>(async (args) => NextResponse.json({ pick: await getPick(args) })),
    setName: route<OnList>(async ({ body: { name }, ...args }) =>
      NextResponse.json({ people: await setOwnName({ ...args, name }) })),
    setPick: route<OnList>(async ({ body: { tmdbId }, ...args }) =>
      NextResponse.json({ pick: await setPick({ ...args, tmdbId }) })),
  };
}

/** For `/api/v1`: the person is whoever the bearer token belongs to. Never reads cookies. */
export const v1VoteRoutes = createVoteRoutes(async (request: Request, operation) => {
  const identity = await resolveBearerIdentity(request);

  return identity ? answerVotes(identity.userClient, operation) : apiError('Unauthorized.', 401);
});
