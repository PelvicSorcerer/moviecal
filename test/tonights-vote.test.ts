/** MOV-757: tonight's vote as the website keeps it, over the server's own rules. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TonightsVote } from '../src/app/watchlist/tonight/tonights-vote';
import { describeTotals, namesOf } from '../src/lib/watchlist-vote/ballot';
import { createVotesServer } from './support/mocks/votes-server';
import { LIST } from './support/mocks/votes-world';

let server: ReturnType<typeof createVotesServer>;
let stored: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers();
  server = createVotesServer();
  server.world.join('ana', 'Ana');
  server.world.join('ben', 'Ben');
  stored = new Map();
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => server.fetch(url, init));
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    removeItem: (key: string) => stored.delete(key),
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Lets everything that is under way finish. */
const settle = () => vi.advanceTimersByTimeAsync(0);

async function open(user = 'ana') {
  server.user = user;
  const tonight = new TonightsVote(LIST, `vote ${user}`);
  await tonight.load();

  return tonight;
}

/** What is on screen, in a few words. */
function screen({ movies, step }: TonightsVote): string {
  switch (step.kind) {
    case 'movie': {
      const { answers, index } = step.ballot;
      const { tmdbId, title } = step.ballot.movies[index].movie;

      return [title, answers[tmdbId]].filter(Boolean).join(' ');
    }
    case 'hand-over': return `hand over to ${step.person.name}`;
    case 'result': return step.result.movies.map(({ fine, no, tmdbId, yes }) =>
      `${movies.find(({ movie }) => movie.tmdbId === tmdbId)!.movie.id}:${yes}${fine}${no}`).join(' ');
    default: return step.kind;
  }
}

/** A letter for each movie, one after another. */
async function give(tonight: TonightsVote, letters: string, user = 'ana') {
  server.user = user;
  for (const letter of letters) {
    tonight.answer(({ f: 'fine', n: 'no', y: 'yes' } as const)[letter as 'f' | 'n' | 'y']);
    await settle();
  }
}

const others = ({ people }: TonightsVote) => people.filter(({ isYou }) => !isYou);

async function startTogether() {
  const ana = await open('ana');
  await ana.start(others(ana), false);
  const ben = await open('ben');
  server.user = 'ana';

  return { ana, ben };
}

async function readAs(tonight: TonightsVote, user: string) {
  server.user = user;
  await tonight.read();
}

describe('voting on everyone’s own phone', () => {
  it('asks for a name the first time, and then who is watching', async () => {
    server.world.join('cat', null);
    const cat = await open('cat');
    expect(screen(cat)).toBe('name');
    await cat.setName('Cat');
    expect(screen(cat)).toBe('set-up');
    expect(cat.summary).toEqual({ detail: 'Vote on what to watch', isOn: false, title: 'Pick for tonight' });
  });

  it('shows a result only once everyone has finished, and then the pick', async () => {
    const { ana, ben } = await startTogether();
    expect(ben.summary?.detail).toBe('A vote is open');
    expect(screen(ana)).toBe('Movie 1');
    await give(ana, 'yfn');
    expect(screen(ana)).toBe('waiting');
    expect(ana.vote?.result).toBeNull();
    expect(ana.summary?.detail).toBe('Waiting for Ben');
    await readAs(ben, 'ben');
    expect(ben.summary?.detail).toBe('Ana is waiting for you');
    await give(ben, 'yyy', 'ben');
    await readAs(ana, 'ana');
    expect([screen(ana), screen(ben)]).toEqual(['1:200 2:110 3:101', '1:200 2:110 3:101']);
    expect(ana.summary?.detail).toBe('Everyone has voted. See the result.');

    await ana.choose(602);
    await readAs(ben, 'ben');
    expect(ana.summary).toEqual({ detail: 'You picked it', isOn: true, title: 'Tonight: Movie 2' });
    expect(ben.summary?.detail).toBe('Picked by Ana');
  });

  it('sends quick changes one after another, so that the last one stays', async () => {
    const { ana } = await startTogether();
    server.changes = [];
    server.isHolding = true;
    ana.answer('yes');
    ana.goBack();
    ana.answer('no');
    ana.goBack();
    ana.answer('yes');
    ana.goBack();
    ana.answer('fine');
    await settle();
    expect(server.changes).toEqual(['PUT vote/ID/answers {"answers":{"601":"yes"}}']);
    server.isHolding = false;
    server.release();
    await settle();
    expect(server.changes.slice(1)).toEqual(['PUT vote/ID/answers {"answers":{"601":"fine"}}']);
    expect(screen(ana)).toBe('Movie 2');
  });

  it('goes back to an answer, also while waiting, and on where the person was', async () => {
    const { ana } = await startTogether();
    await give(ana, 'yf');
    ana.goBack();
    ana.goBack();
    expect(screen(ana)).toBe('Movie 1 yes');
    server.changes = [];
    await give(ana, 'y');
    expect(server.changes).toEqual([]);
    expect(screen(ana)).toBe('Movie 3');
    await give(ana, 'n');
    ana.goBack();
    expect(screen(ana)).toBe('Movie 3 no');
    await give(ana, 'f');
    expect(screen(ana)).toBe('waiting');
  });

  it('goes on at the same movie, and says that the person finished if the page was closed before', async () => {
    const { ana } = await startTogether();
    await give(ana, 'yf');
    expect(screen(await open('ana'))).toBe('Movie 3');
    const id = ana.vote!.id;
    await server.fetch(`/api/watchlist/shared/${LIST}/vote/${id}/answers`, {
      body: JSON.stringify({ answers: { 603: 'no' } }), method: 'PUT',
    });
    const again = await open('ana');
    await settle();
    expect(screen(again)).toBe('waiting');
    expect(again.vote?.people[0].finished).toBe(true);
  });

  it('keeps answers given offline and sends them later', async () => {
    const { ana } = await startTogether();
    server.fail = () => { throw new TypeError('Failed to fetch'); };
    await give(ana, 'yf');
    expect(ana.notice).toContain('keep trying');
    expect(screen(ana)).toBe('Movie 3');
    server.fail = null;
    await vi.advanceTimersByTimeAsync(3000);
    expect(ana.notice).toBeNull();
    expect(screen(await open('ana'))).toBe('Movie 3');
  });

  it('stops and says so when the session expired', async () => {
    const { ana } = await startTogether();
    server.fail = () => Response.json({ error: 'Unauthorized.' }, { status: 401 });
    await give(ana, 'y');
    expect(ana.notice).toBe('Your session expired. Sign in again to continue.');
    server.changes = [];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.changes).toEqual([]);
  });

  it('says when a change came too late, or the vote is over', async () => {
    const { ana, ben } = await startTogether();
    await give(ana, 'yyy');
    await give(ben, 'yyy', 'ben');
    server.user = 'ana';
    ana.goBack();
    await give(ana, 'n');
    expect(ana.message).toBe('Everyone had finished already, so your last change wasn’t saved.');
    expect(screen(ana)).toBe('1:200 2:200 3:200');

    server.user = 'ben';
    await ben.startOver();
    expect(screen(ben)).toBe('set-up');
    await readAs(ana, 'ana');
    expect([screen(ana), ana.message]).toEqual(['set-up', 'That vote is over.']);
    server.user = 'ben';
    await ben.start(others(ben), false);
    await readAs(ana, 'ana');
    expect([screen(ana), ana.message]).toEqual(['Movie 1', 'That vote is over, and there’s a new one.']);
  });

  it('still sends an answer given while the vote is read again after a refusal', async () => {
    const { ana } = await startTogether();
    let refusals = 1;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && refusals-- > 0) return Response.json({ code: 'invalid_input' }, { status: 400 });
      // Given just after the refusal, before the vote is back.
      if (url.endsWith('/people') && refusals === 0) ana.answer('fine');

      return server.fetch(url, init);
    });
    await give(ana, 'y');
    expect(server.changes.at(-1)).toBe('PUT vote/ID/answers {"answers":{"601":"fine"}}');
  });

  it('opens a vote that is open already, and shows nothing of it to someone who wasn’t asked', async () => {
    server.world.join('cat', 'Cat');
    const cat = await open('cat');
    const ben = await open('ben');
    const ana = await open('ana');
    await ana.start(others(ana).filter(({ name }) => name === 'Ben'), false);
    server.user = 'ben';
    await ben.start(others(ben), false);
    expect([screen(ben), ben.message]).toEqual(['Movie 1', 'A vote was already open. This is it.']);
    await readAs(cat, 'cat');
    expect([screen(cat), cat.movies, cat.canStartOver]).toEqual(['not-asked', [], false]);
    expect(cat.summary?.detail).toBe('Ana and Ben are voting');
  });

  it('goes on with more movies, also when someone else asked first, until none are left', async () => {
    server = createVotesServer(10);
    server.world.join('ana', 'Ana');
    server.world.join('ben', 'Ben');
    const { ana, ben } = await startTogether();
    await give(ana, 'nnnnnnnn');
    await give(ben, 'yyyyyyyy', 'ben');
    await ben.addMore();
    expect(screen(ben)).toBe('Movie 9');
    await readAs(ana, 'ana');
    expect(screen(ana)).toBe('Movie 9');
    await give(ana, 'yy');
    await give(ben, 'yy', 'ben');
    await ben.addMore();
    expect(ben.message).toBe('There are no more movies on this list to vote on.');
    expect(screen(ben).startsWith('9:200 10:200')).toBe(true);
  });

  it('says when there is nothing to offer, someone left, the list is gone or it can’t load', async () => {
    server.world.watch('ben', 1, 2, 3);
    const ana = await open('ana');
    const [ben] = others(ana);
    await ana.start([ben], false);
    expect(ana.message).toContain('nothing here to vote on yet');
    server.world.leave('ben');
    await ana.start([ben], false);
    expect(ana.message).toContain('Someone has left this list');
    expect(ana.summary).toBeNull();

    server.world.leave('ana');
    await ana.read();
    expect([screen(ana), ana.summary]).toEqual(['gone', null]);
    server.fail = () => { throw new TypeError('Failed to fetch'); };
    expect(screen(await open('ana'))).toBe('failed');
  });

  it('ignores a read that a change overtook', async () => {
    const ana = await open('ana');
    const reading = ana.read();
    const starting = ana.start(others(ana), false);
    await Promise.all([reading, starting]);
    expect(screen(ana)).toBe('Movie 1');
  });
});

describe('passing one phone around', () => {
  async function pass() {
    server.world.join('cat', 'Cat');
    const ana = await open('ana');
    server.changes = [];
    await ana.start(others(ana), true);

    return ana;
  }

  it('hands over between people, ranks like the server and sends no answers', async () => {
    const ana = await pass();
    for (const [name, letters] of [['Ana', 'ynf'], ['Ben', 'yyf'], ['Cat', 'fyy']]) {
      expect(screen(ana)).toBe(`hand over to ${name}`);
      ana.takePhone();
      expect(screen(ana)).toBe('Movie 1');
      expect(ana.summary?.detail).toBe('You’re voting on this device');
      await give(ana, letters);
    }
    expect(screen(ana)).toBe('1:210 3:120 2:201');
    expect(server.changes).toHaveLength(1);
    expect(server.changes[0]).toContain('POST one-phone-vote');

    await ana.addMore();
    expect(ana.message).toBe('There are no more movies on this list to vote on.');
    await ana.choose(601);
    expect(ana.summary?.title).toBe('Tonight: Movie 1');
  });

  it('goes on after a reload in the same tab, for 12 hours or until it is started over', async () => {
    const ana = await pass();
    ana.takePhone();
    await give(ana, 'y');
    const again = await open('ana');
    expect(screen(again)).toBe('Movie 2');
    again.goBack();
    expect(screen(again)).toBe('Movie 1 yes');
    await again.startOver();
    expect([screen(again), stored.size]).toEqual(['set-up', 0]);

    await again.start(others(again), true);
    vi.setSystemTime(Date.now() + 12 * 60 * 60 * 1000);
    const later = await open('ana');
    expect([screen(later), later.message, stored.size]).toEqual(['set-up', 'That vote is over.', 0]);
  });

  it('gives way to someone’s newer vote only once it is finished', async () => {
    const ana = await pass();
    const ben = await open('ben');
    await ben.start(others(ben), false);
    await readAs(ana, 'ana');
    expect(screen(ana)).toBe('hand over to Ana');
    for (let turn = 0; turn < 3; turn += 1) {
      ana.takePhone();
      await give(ana, 'yyy');
    }
    await ana.read();
    expect([screen(ana), ana.message]).toEqual(['Movie 1', 'That vote is over, and there’s a new one.']);
  });
});

it('puts names and totals in words', () => {
  const people = (...names: Array<string | null>) => names.map((name, id) => ({ id: `${id}`, isYou: false, name }));
  expect(namesOf(people('Ana'))).toBe('Ana');
  expect(namesOf(people('Ana', 'Ben', null))).toBe('Ana, Ben and one other person');
  expect(namesOf(people(null, null))).toBe('2 other people');
  const say = (yes: number, fine: number) => describeTotals({ fine, no: 0, tmdbId: 1, yes });
  expect([say(2, 0), say(0, 2), say(1, 1)]).toEqual(['You both said yes', 'You’re both fine with it', 'One yes, one fine with it']);
  expect([say(3, 0), say(0, 3), say(2, 1)]).toEqual(['Everyone said yes', 'Everyone’s fine with it', '2 yes, 1 fine with it']);
});
