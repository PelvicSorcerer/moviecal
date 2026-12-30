// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  describeNoShowtimes, listDays, readTypedTime, suggestTime,
} from '../src/app/friends/plans/plan-draft';
import { FriendsAndPlan } from '../src/app/friends/plans/start-plan';
import { findE2EShowtimes } from '../src/lib/e2e/showtimes';
import { buildWatchlistMovie } from './support';

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const TODAY = '2026-12-28';
const movie = buildWatchlistMovie(undefined, { releaseDate: '2026-12-25', title: 'Out Now', tmdbId: 7 });
const streaming = { ...movie, showtimesDates: undefined };
const [ben, cat] = [{ id: 'ben', name: 'Ben' }, { id: 'cat', name: 'Cat' }];
const club = { friends: [ben], id: 'club', name: 'Film club', people: [cat, ben], planId: null };
/** Ben is in this one too, as another member with another id. */
const [son, mum] = [{ id: 'son', name: 'Ben' }, { id: 'mum', name: 'Mum' }];
const family = { friends: [son], id: 'family', name: 'Family', people: [mum, son], planId: null };
const show = (circles = [club], shown: Parameters<typeof FriendsAndPlan>[0]['movie'] = movie) => render(
  <FriendsAndPlan circles={circles} isInSeveral={circles.length > 1} movie={shown} showtimesEnabled />,
);
const fetchMock = vi.fn();
type Reply = { body?: unknown; status?: number };
/** Answers by "METHOD /path", in order, and the last one from then on. */
let replies: Record<string, Reply[]> = {};

const calls = (what: string) => fetchMock.mock.calls
  .filter(([url, options]) => `${options?.method ?? 'GET'} ${String(url).split('?')[0]}` === what);
const bodies = () => calls('POST /api/friends/plans').map(([, { body }]) => JSON.parse(body));
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const typeIn = (theater = 'Rialto') => {
  press('Type in a time');
  fireEvent.change(screen.getByLabelText('Theater'), { target: { value: theater } });
  press('Add this time');
};
const madeWith = (...times: object[]) => ({
  body: { plan: { times: times.map((time) => ({ format: null, startsAt: '2026-12-28T19:00', theaterName: 'Rialto', ...time })) } },
});
const refuse = (code: string, status = 409) => ({ body: { code, error: 'x' }, status });
async function open(shown?: Parameters<typeof show>[1]) {
  show([club], shown);
  press('Plan a time');
  await screen.findByRole('heading', { name: 'Plan a time' });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T14:00:00`), toFake: ['Date'] });
  replies = {
    'GET /api/friends/plans': [{ body: { plans: [] } }],
    'GET /api/home-zip': [{ body: { zip: null } }],
  };
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'https://moviecal.test');
    if (pathname === '/api/showtimes') {
      return Response.json(findE2EShowtimes({ date: searchParams.get('date')!, zip: searchParams.get('zip')! }));
    }
    const path = pathname.replace(/[0-9a-f-]{36}$/, 'ID');
    const queue = replies[`${options?.method ?? 'GET'} ${path}`];
    const next = queue && (queue.length > 1 ? queue.shift() : queue[0]);
    if (!next) throw new TypeError('offline');
    return Response.json(next.body ?? {}, { status: next.status ?? 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.setItem('moviecal:showtimes-zip', '66062');
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe('times to ask about', () => {
  it('offers two weeks from today, or from when the movie comes out', () => {
    expect(listDays({ releaseDate: '1999-03-31' }, TODAY)).toHaveLength(14);
    expect(listDays({ releaseDate: null }, TODAY).slice(0, 5))
      .toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
    expect(listDays({ releaseDate: '2027-02-05' }, TODAY)[0]).toBe('2027-02-05');
  });

  it('keeps a typed-in time as the theater’s clock says it', () => {
    expect(readTypedTime({ date: '2027-01-08', hour: '00:15', theater: '  Malco   Grill ' }))
      .toEqual({ city: null, format: null, showing: null, startsAt: '2027-01-08T00:15', theaterName: 'Malco Grill' });
    expect(readTypedTime({ date: '', hour: '19:00', theater: 'Malco' })).toBe('Choose a date and a time.');
    expect(readTypedTime({ date: TODAY, hour: '14:00', theater: 'Malco' })).toBe('That time has already passed.');
    expect(readTypedTime({ date: TODAY, hour: '14:01', theater: ' ' })).toBe('Enter the theater.');
    expect(readTypedTime({ date: TODAY, hour: '14:01', theater: 'x'.repeat(121) })).toMatch(/120 characters/);
  });

  it('suggests the evening, or the next one once it is late', () => {
    expect(suggestTime(TODAY)).toEqual({ date: TODAY, hour: '19:00' });
    vi.setSystemTime(new Date(`${TODAY}T19:00:00`));
    expect(suggestTime(TODAY)).toEqual({ date: '2026-12-29', hour: '19:00' });
  });

  it('says why there are no showtimes', () => {
    expect(describeNoShowtimes(movie, TODAY, true)).toBeNull();
    expect(describeNoShowtimes(movie, TODAY, false)).toMatch(/right now/);
    expect(describeNoShowtimes(streaming, TODAY, true)).toMatch(/doesn’t seem to be in theaters/);
    expect(describeNoShowtimes({ ...streaming, releaseDate: null }, TODAY, true)).toMatch(/aren’t out yet/);
    expect(describeNoShowtimes({
      ...movie, releaseDate: '2027-05-01', showtimesDates: { from: '2027-04-01', until: '2027-07-30' },
    }, TODAY, true)).toMatch(/aren’t out yet/);
  });
});

describe('planning a time from a movie’s page', () => {
  it('opens a plan that is already running, or that a friend just started', async () => {
    render(<FriendsAndPlan circles={[{ ...club, planId: 'p1' }]} isInSeveral={false} movie={movie} showtimesEnabled />);
    expect(screen.queryByText('Film club')).toBeNull();
    expect(screen.getByRole('link', { name: 'See the plan' }).getAttribute('href')).toBe('/friends/plans/p1');
    cleanup();

    replies['GET /api/friends/plans'] = [{ body: { plans: [{ circle: { id: 'club' }, id: 'p2', movie: { tmdbId: 7 } }] } }];
    show();
    expect(fetchMock).not.toHaveBeenCalled();
    press('Plan a time');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/friends/plans/p2'));
    expect(calls('GET /api/showtimes')).toEqual([]);
  });

  it('asks about showings on different days, and looks each day up once', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /4:30 PM at AMC Test Town 12, IMAX/ }));
    expect(button(/7:00 PM · Sold out/).disabled).toBe(true);
    expect(button(/1:15 PM · Started/).disabled).toBe(true);
    press('Tuesday, December 29');
    fireEvent.click(await screen.findByRole('button', { name: /12:10 PM at Malco/ }));
    press('Monday, December 28, 1 time chosen');
    expect(button(/4:30 PM at/).getAttribute('aria-pressed')).toBe('true');
    expect(calls('GET /api/showtimes')).toHaveLength(2);

    fireEvent.click(screen.getByRole('checkbox', { name: /Cat/ }));
    replies['POST /api/friends/plans'] = [{ ...madeWith(), status: 201 }];
    press('Ask about 2 times');
    fireEvent.click(button('Sending…'));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const [body, ...others] = bodies();
    expect(others).toEqual([]);
    expect(router.push).toHaveBeenCalledWith(`/friends/plans/${body.id}?notice=asked`);
    expect(body).toMatchObject({
      memberIds: ['cat', 'ben'],
      times: [
        { showing: { date: TODAY, id: 'amc-102', source: 'amc', zip: '66062' }, startsAt: `${TODAY}T16:30` },
        { showing: { date: '2026-12-29', id: 'api-cinema-12:10', source: 'api-cinema', zip: '66062' } },
      ],
      tmdbId: 7,
    });
  });

  it('works without showtimes, and looks none up', async () => {
    await open(streaming);
    expect(button('Choose a time').disabled).toBe(true);
    typeIn();
    fireEvent.click(screen.getByRole('checkbox', { name: /Ben/ }));
    expect(button('Choose who to ask').disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Ben/ }));
    expect(button('Ask about 1 time').disabled).toBe(false);
    expect(calls('GET /api/showtimes')).toEqual([]);
  });

  it('finds the plan when only the answer was lost, and sends times it lacks once more', async () => {
    await open(streaming);
    typeIn();
    typeIn('Malco');
    replies['GET /api/friends/plans/ID'] = [madeWith({}), madeWith({}, { theaterName: 'Malco' })];
    press('Ask about 2 times');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const [one, two, ...others] = bodies();
    expect([two.id, others]).toEqual([one.id, []]);
  });

  it('keeps the choices and the plan’s id when asking fails', async () => {
    await open(streaming);
    typeIn();
    replies['GET /api/friends/plans/ID'] = [refuse('plan_not_found', 404)];
    replies['GET /api/friends/circles/club'] = [{ body: { circle: { members: [{ ...ben, isYou: false }] } } }];
    replies['POST /api/friends/plans'] = [
      refuse('rate_limited', 503), refuse('member_not_found', 404), refuse('time_past'), { body: {}, status: 401 },
    ];

    for (const message of [
      /Your choices are still here\. Too many movie lookups/, /no longer in your circle/,
      /already started/, /session expired/,
    ]) {
      press('Ask about 1 time');
      expect(await screen.findByText(message)).toBeTruthy();
    }

    expect(screen.queryByRole('checkbox', { name: /Cat/ })).toBeNull();
    expect(new Set(bodies().map(({ id }) => id)).size).toBe(1);
  });

  it('takes out a time that has started by the time of asking', async () => {
    await open(streaming);
    typeIn();
    vi.setSystemTime(new Date(`${TODAY}T19:00:00`));
    press('Ask about 1 time');
    expect(await screen.findByText(/already started/)).toBeTruthy();
    expect(button('Choose a time').disabled).toBe(true);
    expect(bodies()).toEqual([]);
  });
});

describe('planning a time for someone in several circles', () => {
  const names = () => screen.getAllByRole('checkbox').map((each) => each.closest('label')!.textContent);
  const openFor = async (circle: string) => {
    press(`Plan a time with ${circle}`);
    await screen.findByRole('heading', { name: `Plan a time with ${circle}` });
  };

  it('has a row for each circle with its own friends and button', () => {
    show([{ ...club, friends: [ben, cat], planId: 'p1' }, family]);
    const [first, second, ...others] = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(first).toMatch(/^Film clubBen, Cat/);
    expect(second).toMatch(/^FamilyBen/);
    expect(others).toEqual([]);
    expect(screen.getByRole('link', { name: 'See the plan with Film club' }).getAttribute('href'))
      .toBe('/friends/plans/p1');
    expect(button('Plan a time with Family')).toBeTruthy();
  });

  it('names the circle when only one of them has someone who wants to see it', () => {
    render(<FriendsAndPlan circles={[family]} isInSeveral movie={movie} showtimesEnabled />);
    expect(screen.getByRole('listitem').textContent).toMatch(/^FamilyBen/);
  });

  it('looks for a plan a friend just started in the same circle only', async () => {
    replies['GET /api/friends/plans'] = [{
      body: { plans: [{ circle: { id: 'club' }, id: 'p2', movie: { tmdbId: 7 } }] },
    }];
    show([club, family], streaming);
    await openFor('Family');
    expect(router.push).not.toHaveBeenCalled();
    press('Plan a time with Film club');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/friends/plans/p2'));
  });

  it('has one form open at a time, and keeps each circle’s choices to itself', async () => {
    show([club, family], streaming);
    await openFor('Film club');
    expect(names()).toEqual(['BenWants to see it', 'Cat']);
    fireEvent.click(screen.getByRole('checkbox', { name: /Cat/ }));
    typeIn();

    await openFor('Family');
    expect(screen.queryByRole('heading', { name: 'Plan a time with Film club' })).toBeNull();
    expect(names()).toEqual(['BenWants to see it', 'Mum']);
    expect(button('Choose a time').disabled).toBe(true);
    typeIn('Malco');
    replies['POST /api/friends/plans'] = [refuse('movie_unavailable', 503)];
    replies['GET /api/friends/plans/ID'] = [refuse('plan_not_found', 404)];
    press('Ask about 1 time');
    await screen.findByText(/couldn’t ask your friends/);

    // The other circle has what was chosen there, and its own plan.
    await openFor('Film club');
    expect(screen.queryByText(/couldn’t ask your friends/)).toBeNull();
    press('Ask about 1 time');
    await screen.findByText(/couldn’t ask your friends/);
    const [toFamily, toClub] = bodies();
    expect(toFamily).toMatchObject({ memberIds: ['son'], times: [{ theaterName: 'Malco' }] });
    expect(toClub).toMatchObject({ memberIds: ['cat', 'ben'], times: [{ theaterName: 'Rialto' }] });
    expect(toClub.id).not.toBe(toFamily.id);
  });

  it('asks again under the same id after a lost answer, also when another form was open in between', async () => {
    show([club, family], streaming);
    await openFor('Family');
    typeIn();
    press('Ask about 1 time');
    await screen.findByText(/couldn’t ask your friends/);
    await openFor('Film club');
    await openFor('Family');
    replies['GET /api/friends/plans/ID'] = [madeWith({})];
    press('Ask about 1 time');
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const [one, two, ...others] = bodies();
    expect([two, others]).toEqual([one, []]);
    expect(one.memberIds).toEqual(['son']);
  });

  it('looks at the same circle again when someone in it can’t be asked', async () => {
    show([club, family], streaming);
    await openFor('Family');
    typeIn();
    replies['POST /api/friends/plans'] = [refuse('member_not_found', 404)];
    replies['GET /api/friends/plans/ID'] = [refuse('plan_not_found', 404)];
    replies['GET /api/friends/circles/family'] = [
      { body: { circle: { members: [{ ...mum, isYou: false }, { ...son, isYou: false }] } } },
      { body: { circle: null } },
    ];
    press('Ask about 1 time');
    expect(await screen.findByText(/no longer in Family\. Check who/)).toBeTruthy();
    press('Ask about 1 time');
    expect(await screen.findByText('You’re no longer in Family, so there’s nobody to ask.')).toBeTruthy();
    expect(button('Choose who to ask').disabled).toBe(true);
  });
});
