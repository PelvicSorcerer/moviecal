/** MOV-757: tonight's vote as the website keeps it, over the server's own rules. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TonightsVote } from '../src/app/watchlist/tonight/tonights-vote';
import { describeTotals, namesOf } from '../src/lib/watchlist-vote/ballot';
import { describeShowing, describeTimes, toTheaters } from '../src/lib/watchlist-vote/still-playing';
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
    expect(cat.summary).toMatchObject({ detail: 'Vote on what to watch', isOn: false, title: 'Pick for tonight' });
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
    expect(ana.summary).toMatchObject({ detail: 'You picked it', isOn: true, title: 'Tonight: Movie 2' });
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

describe('at a theater', () => {
  /** Two hours in which Movie 1 has one showing, Movie 2 two and Movie 3 one, in minutes from now. */
  const TONIGHT: Array<[number, number[]]> = [[601, [30]], [602, [30, 120]], [603, [60]]];

  beforeEach(() => TONIGHT.forEach(([tmdbId, minutes]) => server.world.playing.set(tmdbId, minutes)));

  /** Time goes by on both sides, and whoever has the vote open looks at the clock. */
  async function goOn(minutes: number, ...open: TonightsVote[]) {
    vi.setSystemTime(Date.now() + minutes * 60_000);
    open.forEach((tonight) => tonight.leaveOutStarted());
    await settle();
  }

  async function startNear(zip = '72712', onOnePhone = false) {
    const ana = await open('ana');
    await ana.start(others(ana), onOnePhone, zip);

    return ana;
  }

  it('offers only what plays, near the ZIP code and on the day of whoever starts', async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 18));
    server.world.playing.delete(602);
    const ana = await startNear();
    expect(server.world.searches).toEqual([{ date: '2026-12-31', tmdbIds: [601, 602, 603], zip: '72712' }]);
    expect(ana.movies.map(({ movie }) => movie.tmdbId)).toEqual([601, 603]);
    expect(ana.area).toMatchObject({ date: '2026-12-31', place: 'theater', zip: '72712' });
    expect(ana.credits.map(({ name }) => name)).toEqual(['API Cinéma']);
    expect(ana.summary?.title).toBe('Pick for tonight at a theater');

    server.world.join('cat', 'Cat');
    const cat = await open('cat');
    expect([screen(cat), cat.area.zip, cat.summary?.title]).toEqual(['not-asked', undefined, 'Pick for tonight at a theater']);
    server.user = 'ana';
    await ana.startOver();
    await ana.start(others(ana).slice(0, 1), false);
    expect(ana.summary?.title).toBe('Pick for tonight at home');
    expect(ana.nextStart).toBeNull();
  });

  it('leaves a movie out once its last showing starts, from voting to the pick', async () => {
    const ana = await startNear();
    const ben = await open('ben');
    server.user = 'ana';
    await goOn(30, ana);
    expect(screen(ana)).toBe('Movie 2');
    expect(ana.movies[0].showings).toHaveLength(1);
    expect(ana.ranOutText).toBe('1 movie left out: its last showing has started.');
    await give(ana, 'yy');
    await goOn(0, ben);
    await give(ben, 'yn', 'ben');
    await readAs(ana, 'ana');
    expect(screen(ana)).toBe('2:200 3:101');

    // The movie someone turned down goes too, and says nothing about the rest.
    await ana.choose(602);
    expect(ana.summary?.next).toMatch(/^Next: .* · Towne Cinema, 4 mi$/);
    await goOn(30, ana);
    expect(screen(ana)).toBe('2:200');
    expect(ana.ranOutText).toBe('2 movies left out: their last showings have started.');
    server.changes = [];
    await ana.choose(603);
    expect(ana.message).toBe('That movie’s last showing has started. Choose another one.');
    expect(server.changes).toEqual([]);

    // With a result and no movies, nothing has been turned down.
    await goOn(60, ana);
    expect(ana.vote?.result?.nothingSuitsEveryone).toBe(true);
    expect(screen(ana)).toBe('ran-out');
    expect(ana.ranOutText).toBeNull();
    expect(ana.summary?.next).toBeNull();
    await ana.read();
    expect(screen(ana)).toBe('ran-out');
    await ana.startOver();
    expect(screen(ana)).toBe('set-up');
  });

  it('never says that there is a result to see when everything ran out', async () => {
    const ana = await startNear();
    const ben = await open('ben');
    await give(ana, 'yyy');
    await give(ben, 'yyy', 'ben');
    await readAs(ana, 'ana');
    expect(ana.summary?.detail).toBe('Everyone has voted. See the result.');
    await goOn(120, ana);
    expect(ana.summary?.detail).toBe('Every movie’s last showing has started');
  });

  it('lets someone who wasn’t asked start a vote once everything ran out', async () => {
    const ana = await startNear();
    server.world.join('cat', 'Cat');
    const cat = await open('cat');
    expect([screen(cat), cat.summary?.isOn]).toEqual(['not-asked', true]);
    await goOn(120, ana);
    await readAs(cat, 'cat');
    expect([screen(cat), cat.message]).toEqual(['set-up', null]);
    expect(cat.summary).toMatchObject({ isOn: false, title: 'Pick for tonight' });
  });

  it('finishes when the only movie without an answer runs out', async () => {
    const ana = await startNear();
    ana.answer('yes');
    await settle();
    await give(ana, 'y');
    server.changes = [];
    await goOn(60, ana);
    expect(server.changes).toEqual(['PUT vote/ID/finish']);
    expect(screen(ana)).toBe('waiting');
  });

  it('goes on to the next person on one phone, and never offers again what ran out', async () => {
    const ana = await startNear('72712', true);
    expect(ana.area).toMatchObject({ place: 'theater', zip: '72712' });
    ana.takePhone();
    await give(ana, 'yy');
    expect(screen(ana)).toBe('Movie 3');
    await goOn(60, ana);
    expect(screen(ana)).toBe('hand over to Ben');
    ana.takePhone();
    await give(ana, 'y');
    expect(screen(ana)).toBe('2:200');

    server.world.playing.set(601, [30]);
    await ana.addMore();
    expect(ana.message).toBe('There are no more movies on this list to vote on.');
    const again = await open('ana');
    expect([screen(again), again.ranOutText]).toEqual(['2:200', '2 movies left out: their last showings have started.']);
    await goOn(60, again);
    expect([screen(again), again.summary?.detail]).toEqual(['ran-out', 'Every movie’s last showing has started']);
  });

  it('looks near the same ZIP code for more', async () => {
    server.world.playing.delete(603);
    const ana = await startNear('72712', true);
    for (let turn = 0; turn < 2; turn += 1) {
      ana.takePhone();
      await give(ana, 'nn');
    }
    await ana.addMore();
    expect(ana.message).toBe('Nothing else on this list plays tonight near 72712.');
    server.world.playing.set(603, [60]);
    await ana.addMore();
    expect(server.world.searches.at(-1)).toMatchObject({ tmdbIds: [603], zip: '72712' });
    ana.takePhone();
    expect(screen(ana)).toBe('Movie 3');
  });

  it.each([
    [{ lookups: 0, status: 'unknown-zip' }, /^We don’t know ZIP code 72712\./],
    [{ lookups: 1, movies: [], notChecked: [], status: 'found' }, /^Nothing on this list plays tonight near 72712\.$/],
    [{ lookups: 0, status: 'too-many-lookups' }, /five times today.* You can search again on \w+day, \w+ \d+, at /],
    [{ lookups: 1, resetsAt: '2027-01-04T00:00:00.000Z', status: 'limit-reached' }, /used up\. They start again on \w+day, January \d, at /],
    [{ lookups: 1, status: 'busy' }, /^Too many people/],
    [{ lookups: 1, status: 'unavailable' }, /^Showtimes can’t be checked right now/],
  ] as const)('starts nothing and says why for %j', async (answer, text) => {
    server.world.refuse(answer as never);
    const ana = await startNear();
    expect([screen(ana), ana.isSearchRefused]).toEqual(['set-up', true]);
    expect(ana.message).toMatch(text);
    ana.forgetMessage();
    expect([ana.message, ana.isSearchRefused]).toEqual([null, false]);
  });

  it('says what counts when nobody could vote on anything, by where they are watching', async () => {
    server.world.watch('ben', 1, 2, 3);
    const ana = await startNear();
    expect(ana.message).toBe('There’s nothing here to vote on yet. A movie counts if nobody who’s watching has seen it.');
    expect(ana.isSearchRefused).toBe(false);
    await ana.start(others(ana), false);
    expect(ana.message).toContain('once it can be watched at home');
  });
});

it('puts showings in words, and groups them by theater', () => {
  const at = (time: string, distanceMiles: number | null = 4.2, theaterName = 'Grand', bookingUrl: string | null = null) => ({
    bookingUrl, city: 'Rogers', distanceMiles, format: null, source: 'api-cinema',
    startsAt: `2026-12-31T${time}`, startsAtMoment: '2027-01-01T01:00:00.000Z', theaterName,
  });
  expect(describeTimes([at('19:10'), at('19:10', 9, 'Plaza'), at('20:30')], '2026-12-31')).toBe('Tonight 7:10 PM, 8:30 PM');
  expect(describeTimes(['19:10', '20:30', '21:45', '22:00'].map((time) => at(time)))).toBe('Tonight 7:10 PM, 8:30 PM, 9:45 PM and later');
  expect(describeShowing(at('19:10'))).toBe('7:10 PM · Grand, 4 mi');
  expect(describeShowing(at('19:10', 0.4), undefined, true)).toBe('7:10 PM at Grand, less than 1 mile away');
  expect(describeShowing(at('19:10', null))).toBe('7:10 PM · Grand');
  const theaters = toTheaters([
    at('19:10', 9, 'Plaza', 'javascript:alert(1)'), at('19:10'), at('19:10'), at('20:30', 4.2, 'Grand', 'https://example.com'),
  ]);
  expect(theaters.map(({ name, showings }) => [name, showings.map(({ bookingUrl }) => bookingUrl)]))
    .toEqual([['Grand', [null, 'https://example.com']], ['Plaza', [null]]]);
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
