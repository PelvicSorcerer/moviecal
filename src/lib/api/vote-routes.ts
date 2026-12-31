import { NextResponse, after } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { FriendsError } from '../friends';
import { sendVoteNews } from '../notifications/send-vote-news';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { createSupabaseVoteRepository } from '../supabase/watchlist-vote';
import {
  VoteError, addMoreMovies, chooseForOnePhone, endVote, finishVote, getPick, getVote, listPeople,
  saveAnswers, setOwnName, setPick, startVote, voteNews, type VoteNews,
  type VoteRepository,
} from '../watchlist-vote';
import { readBodyFields } from './friends';
import { apiError, handleDomainError } from './response';

export type VoteOperation = (repository: VoteRepository) => Promise<NextResponse>;
type Handler<R, P> = (request: R, context: { params: Promise<P> }) => Promise<NextResponse>;
type OnList = { watchlistId: string };
type OnVote = OnList & { voteId: string };

/** Tells people on their phones once the request has been answered. Never fails. */
function notifyLater(news: VoteNews | null): void {
  try {
    if (news) after(() => sendVoteNews(news));
  } catch (error) {
    console.error('Could not schedule notifications about a vote.', error);
  }
}

/** `userClient` must be signed in as the person the request comes from. */
export const openVotes = (userClient: ServerSupabaseClient, userId: string): VoteRepository =>
  createSupabaseVoteRepository({ adminClient: createServerSupabaseServiceRoleClient(), userClient, userId });

export async function answerVotes(
  open: () => VoteRepository,
  operation: VoteOperation,
): Promise<NextResponse> {
  try {
    return await operation(open());
  } catch (error) {
    // A name is checked by the rules for friends circles.
    if (error instanceof FriendsError) return apiError(error.message, error.status, error.code);

    return error instanceof VoteError
      ? apiError(error.message, error.status, error.code, error.resetsAt)
      : handleDomainError(error);
  }
}

/**
 * Names, tonight's vote and tonight's pick, once for the app and once for the
 * website. `run` finds the person a request comes from, or answers it itself.
 */
export function createVoteRoutes<R extends Request>(
  run: (request: R, operation: VoteOperation) => Promise<NextResponse>,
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
    chooseForOnePhone: route<OnList>(async ({ body: { date, memberIds, offered, place, zip }, ...args }) =>
      NextResponse.json(await chooseForOnePhone({ ...args, date, memberIds, offered, place, zip }))),
    end: route<OnVote>(async (args) => {
      await endVote(args);

      return new NextResponse(null, { status: 204 });
    }),
    finish: route<OnVote>(async (args) => {
      const { openedResult, vote } = await finishVote(args);
      if (openedResult) notifyLater(voteNews('vote-finished', vote));

      return NextResponse.json({ vote });
    }),
    more: route<OnVote>(async (args) => {
      const answer = await addMoreMovies(args);
      if (answer.added) notifyLater(voteNews('vote-more', answer.vote));

      return NextResponse.json(answer);
    }),
    people: route<OnList>(async (args) => NextResponse.json({ people: await listPeople(args) })),
    pick: route<OnList>(async (args) => NextResponse.json({ pick: await getPick(args) })),
    setName: route<OnList>(async ({ body: { name }, ...args }) =>
      NextResponse.json({ people: await setOwnName({ ...args, name }) })),
    setPick: route<OnList>(async ({ body: { tmdbId }, ...args }) =>
      NextResponse.json({ pick: await setPick({ ...args, tmdbId }) })),
    start: route<OnList>(async ({ body: { date, memberIds, place, zip }, ...args }) => {
      const answer = await startVote({ ...args, date, memberIds, place, zip });
      if (answer.started) notifyLater(voteNews('vote-started', answer.vote));

      return NextResponse.json(answer, { status: answer.started ? 201 : 200 });
    }),
    vote: route<OnList>(async (args) => NextResponse.json({ vote: await getVote(args) })),
  };
}

/** For `/api/v1`: the person is whoever the bearer token belongs to. Never reads cookies. */
export const v1VoteRoutes = createVoteRoutes(async (request: Request, operation) => {
  const identity = await resolveBearerIdentity(request);

  return identity ? answerVotes(() => openVotes(identity.userClient, identity.user.id), operation) : apiError('Unauthorized.', 401);
});
