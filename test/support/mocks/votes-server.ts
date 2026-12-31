import {
  VoteError, addMoreMovies, chooseForOnePhone, endVote, finishVote, getPick, getVote, listPeople,
  saveAnswers, setOwnName, setPick, startVote,
} from '../../../src/lib/watchlist-vote';
import { createVotesWorld, votableMovie } from './votes-world';

type Body = Record<string, unknown>;

/**
 * The website's routes for votes in a page test, for whoever is signed in, over a
 * list of `count` movies. `hold` keeps answers back until `release`.
 */
export function createVotesServer(count = 3) {
  const world = createVotesWorld(Array.from({ length: count }, (_, index) => votableMovie(index + 1)));
  const waiting: Array<() => void> = [];
  const server = {
    /** What was sent, without the reads. */
    changes: [] as string[],
    fail: null as (() => Response) | null,
    fetch: async (url: string, { body, method = 'GET' }: RequestInit = {}) => {
      if (url === '/api/home-zip' || url === '/api/nearest-zip') {
        return server.fail?.() ?? Response.json({ zip: url === '/api/home-zip' ? server.homeZip : '38103' });
      }

      const [, watchlistId, path] = /^\/api\/watchlist\/shared\/([^/]+)\/(.+)$/.exec(url)!;
      const fields: Body = body ? JSON.parse(String(body)) : {};
      const [, voteId = '', action = ''] = path.split('/');

      if (method !== 'GET') {
        server.changes.push(`${method} ${path.replace(/[0-9a-f-]{36}/, 'ID')} ${body ?? ''}`.trim());
        if (server.isHolding) await new Promise<void>((resolve) => { waiting.push(resolve); });
      }
      if (server.fail) return server.fail();

      const args = { repository: world.repositoryFor(server.user), voteId, watchlistId };
      const answers: Record<string, () => Promise<unknown>> = {
        'DELETE vote': () => endVote(args),
        'GET people': async () => ({ people: await listPeople(args) }),
        'GET pick': async () => ({ pick: await getPick(args) }),
        'GET vote': async () => ({ vote: await getVote(args) }),
        'POST more': () => addMoreMovies(args),
        'POST one-phone-vote': () => chooseForOnePhone(
          { ...args, ...fields, memberIds: fields.memberIds, offered: fields.offered },
        ),
        'POST vote': () => startVote({ ...args, ...fields, memberIds: fields.memberIds }),
        'PUT answers': async () => ({ vote: await saveAnswers({ ...args, answers: fields.answers }) }),
        'PUT finish': async () => ({ vote: (await finishVote(args)).vote }),
        'PUT people': async () => ({ people: await setOwnName({ ...args, name: fields.name }) }),
        'PUT pick': async () => ({ pick: await setPick({ ...args, tmdbId: fields.tmdbId }) }),
      };

      try {
        const answer = await answers[`${method} ${action || path.split('/')[0]}`]();

        return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer);
      } catch (error) {
        const { code, message, resetsAt, status } = error as VoteError;

        return Response.json({ code, error: message, resetsAt }, { status });
      }
    },
    homeZip: null as string | null,
    isHolding: false,
    release() { waiting.shift()?.(); },
    user: 'ana',
    world,
  };

  return server;
}
