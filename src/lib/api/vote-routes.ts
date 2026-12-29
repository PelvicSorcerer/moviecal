import { NextResponse } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { FriendsError } from '../friends';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { createSupabaseVoteRepository } from '../supabase/watchlist-vote';
import {
  VoteError, addMoreMovies, chooseForOnePhone, endVote, finishVote, getPick, getVote, listPeople,
  saveAnswers, setOwnName, setPick, startVote, type VoteRepository,
} from '../watchlist-vote';
import { readBodyFields } from './friends';
import { apiError, handleDomainError } from './response';

type Operation = (repository: VoteRepository) => Promise<NextResponse>;
type Handler<R, P> = (request: R, context: { params: Promise<P> }) => Promise<NextResponse>;
type OnList = { watchlistId: string };
type OnVote = OnList & { voteId: string };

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
 * Names, tonight's vote and tonight's pick, once for the app and once for the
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
    answers: route<OnVote>(async ({ body: { answers }, ...args }) =>
      NextResponse.json({ vote: await saveAnswers({ ...args, answers }) })),
    chooseForOnePhone: route<OnList>(async ({ body: { memberIds, offered }, ...args }) =>
      NextResponse.json({ movies: await chooseForOnePhone({ ...args, memberIds, offered }) })),
    end: route<OnVote>(async (args) => {
      await endVote(args);

      return new NextResponse(null, { status: 204 });
    }),
    finish: route<OnVote>(async (args) => NextResponse.json({ vote: await finishVote(args) })),
    more: route<OnVote>(async (args) => NextResponse.json(await addMoreMovies(args))),
    people: route<OnList>(async (args) => NextResponse.json({ people: await listPeople(args) })),
    pick: route<OnList>(async (args) => NextResponse.json({ pick: await getPick(args) })),
    setName: route<OnList>(async ({ body: { name }, ...args }) =>
      NextResponse.json({ people: await setOwnName({ ...args, name }) })),
    setPick: route<OnList>(async ({ body: { tmdbId }, ...args }) =>
      NextResponse.json({ pick: await setPick({ ...args, tmdbId }) })),
    start: route<OnList>(async ({ body: { memberIds }, ...args }) => {
      const answer = await startVote({ ...args, memberIds });

      return NextResponse.json(answer, { status: answer.started ? 201 : 200 });
    }),
    vote: route<OnList>(async (args) => NextResponse.json({ vote: await getVote(args) })),
  };
}

/** For `/api/v1`: the person is whoever the bearer token belongs to. Never reads cookies. */
export const v1VoteRoutes = createVoteRoutes(async (request: Request, operation) => {
  const identity = await resolveBearerIdentity(request);

  return identity ? answerVotes(identity.userClient, operation) : apiError('Unauthorized.', 401);
});
