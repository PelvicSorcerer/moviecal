/**
 * MOV-644: three people plan a movie through the v1 routes, from starting to
 * picking and cancelling, against a real database. Only showtimes are stubbed.
 * MOV-662: each step reaches the phones it should. Apple is stubbed.
 * MOV-645: each step shows in the calendar feeds of the people going, and only theirs.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const lookUpShowtimes = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/showtimes/lookup', () => ({ lookUpShowtimes }));
const push = vi.hoisted(() => ({ after: vi.fn(), sendPushes: vi.fn() }));
vi.mock('next/server', async (load) => ({ ...await load<object>(), after: push.after }));
vi.mock('../src/lib/notifications/apple-push', () => ({
  getProviderToken: () => 'provider-token', sendPushes: push.sendPushes,
}));

import { GET as calendarFeed } from '../src/app/api/calendar/[token]/route';
import * as circlesRoute from '../src/app/api/v1/friends/circles/route';
import * as namedInviteRoute from '../src/app/api/v1/friends/circles/[circleId]/invite/route';
import * as joinAnotherRoute from '../src/app/api/v1/friends/circles/join/route';
import * as circleRoute from '../src/app/api/v1/friends/route';
import * as inviteRoute from '../src/app/api/v1/friends/invite/route';
import * as joinRoute from '../src/app/api/v1/friends/join/route';
import * as meRoute from '../src/app/api/v1/friends/me/route';
import * as plansRoute from '../src/app/api/v1/friends/plans/route';
import * as planRoute from '../src/app/api/v1/friends/plans/[planId]/route';
import * as answerRoute from '../src/app/api/v1/friends/plans/[planId]/answer/route';
import * as goingRoute from '../src/app/api/v1/friends/plans/[planId]/going/route';
import * as pickRoute from '../src/app/api/v1/friends/plans/[planId]/pick/route';
import * as timesRoute from '../src/app/api/v1/friends/plans/[planId]/times/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-644 real-stack tests require local Supabase.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const tmdbId = randomInt(1_500_000_000, 2_000_000_000);
const planId = randomUUID();
const people: Array<{ email: string; id: string; token: string }> = [];
let answers = '';

type Person = typeof people[number];
type Handler = (request: Request, context: { params: Promise<{ planId: string }> }) =>
  Promise<Response>;

async function call(person: Person, handler: Handler, body?: unknown) {
  const response = await handler(new Request('https://moviecal.test/api/v1/friends', {
    body: JSON.stringify(body), headers: { authorization: `Bearer ${person.token}` }, method: 'POST',
  }), { params: Promise.resolve({ planId }) });
  const text = await response.text();
  answers += text;

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

/** The timed events in someone's calendar feed. */
async function showingsOf({ email, id }: Person): Promise<string[]> {
  const response = await calendarFeed(
    new Request('https://moviecal.test/api/calendar'),
    { params: Promise.resolve({ token: `mov645-${id}` }) },
  );
  expect(response.status).toBe(200);
  const feed = (await response.text()).replace(/\r\n /g, '');
  expect(feed).not.toMatch(/Ana|Ben|Cat|Mum|Film club/);
  expect(feed).not.toContain(email);

  return feed.split('BEGIN:VEVENT').filter((event) => /DTSTART:/.test(event));
}

/** Lets the server send what it has to, and returns which phones got what. */
async function pushesSent(answerFor = (_phone: string): object => ({ status: 200 })): Promise<string[]> {
  const sent: string[] = [];
  push.sendPushes.mockImplementation(async (pushes) => pushes.map(
    ({ deviceToken, payload }: { deviceToken: string; payload: { kind: string } }) => {
      sent.push(`${payload.kind} ${deviceToken}`);
      return answerFor(deviceToken);
    },
  ));
  for (const [send] of push.after.mock.calls.splice(0)) await send();

  return sent.sort();
}

const goingOf = (plan: { people: Array<{ going: boolean | null; name: string }> }) =>
  plan.people.map(({ going, name }) => [name, going]);

describe('v1 movie plan routes — real database', () => {
  beforeAll(async () => {
    expect((await admin.from('movies').insert({
      raw_json: { poster_path: '/matrix.jpg', runtime: 136 }, title: 'The Matrix', tmdb_id: tmdbId,
    })).error).toBeNull();

    for (let index = 0; index < 3; index += 1) {
      const runId = randomUUID();
      const credentials = { email: `rs-mov644-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
      const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      expect(created.error).toBeNull();
      const signedIn = await createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options)
        .auth.signInWithPassword(credentials);
      expect(signedIn.error).toBeNull();
      expect((await admin.from('calendar_tokens').insert({
        token: `mov645-${created.data.user!.id}`, user_id: created.data.user!.id,
      })).error).toBeNull();
      people.push({
        email: credentials.email,
        id: created.data.user!.id,
        token: signedIn.data.session!.access_token,
      });
    }
  }, 60_000);

  afterEach(() => {
    for (const { email, id } of people) {
      expect(answers).not.toContain(id);
      expect(answers).not.toContain(email);
    }
  });

  afterAll(async () => {
    for (const { id } of people) await admin.auth.admin.deleteUser(id);
    await admin.from('movies').delete().eq('tmdb_id', tmdbId);
  }, 60_000);

  it('starts, answers, picks, drops out, changes and cancels', async () => {
    const [ana, ben, cat] = people;
    await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Film club' });
    const { inviteUrl } = (await call(ana, inviteRoute.POST)).body;
    const token = new URL(inviteUrl).pathname.split('/').pop();
    await call(ben, joinRoute.POST, { memberName: 'Ben', token });
    const { circle } = (await call(cat, joinRoute.POST, { memberName: 'Cat', token })).body;
    const [, benId] = circle.members.map(({ id }: { id: string }) => id);

    // Ana and Cat have a phone each, and Ben has two.
    const phones = ['a1', 'b1', 'b2', 'c1'].map((name) => `${name}${randomUUID().replaceAll('-', '')}`);
    const [anaPhone, benPhone, benTablet, catPhone] = phones;
    for (const [index, person] of [ana, ben, ben, cat].entries()) {
      expect((await admin.rpc('register_push_device', {
        device_token: phones[index], target_user_id: person.id,
      })).error).toBeNull();
    }

    // Next year, so that no time here is ever past. 02:30 never happens where clocks change.
    const year = new Date().getUTCFullYear() + 1;
    lookUpShowtimes.mockResolvedValue({
      sources: [{
        source: 'api-cinema',
        status: 'ok',
        theaters: [{
          city: 'Memphis', distanceMiles: 3, id: 't', name: 'Malco Paradiso',
          showings: [{
            auditorium: 'Auditorium 11', bookingUrl: null, format: 'IMAX', id: 's', soldOut: false,
            startsAt: `${year}-03-10T23:59`,
          }, {
            auditorium: '4', bookingUrl: null, format: null, id: 's2', soldOut: false,
            startsAt: `${year}-03-15T19:00`,
          }],
          ticketsUrl: 'https://go.api-cinema.com/c/x',
        }],
      }],
    });
    const chosen = {
      startsAt: `${year}-03-10T23:59`, theaterName: 'Malco Paradiso',
      showing: { date: `${year}-03-10`, id: 's', source: 'api-cinema', zip: '38103' },
    };
    const typed = { startsAt: `${year}-03-14T02:30`, theaterName: 'The Drive-In' };
    const request = {
      id: planId, memberIds: [benId], timeZone: 'America/Chicago', times: [chosen, typed], tmdbId,
    };
    const started = await call(ana, plansRoute.POST, request);
    expect(started.status).toBe(201);
    expect(started.body.plan).toMatchObject({
      canManage: true,
      credits: [{ name: 'API Cinéma' }],
      movie: { posterPath: '/matrix.jpg', title: 'The Matrix', tmdbId },
      people: [{ answer: 'none', going: null, isYou: true, name: 'Ana' }, { id: benId }],
      pickedTimeId: null,
      times: [
        {
          auditorium: 'Auditorium 11', city: 'Memphis', format: 'IMAX', startsAt: `${year}-03-10T23:59`,
          ticketsUrl: 'https://go.api-cinema.com/c/x', timeZone: 'America/Chicago',
        },
        { ...typed, auditorium: null, bookingUrl: null, city: null, format: null, ticketsUrl: null },
      ],
    });
    expect((await call(ana, plansRoute.POST, request)).body).toEqual(started.body);
    // Apple lost sight of one of Ben's phones long ago, and says that the other is gone.
    expect(await pushesSent((phone) => (phone === benPhone
      ? { reason: 'Unregistered', status: 410, timestamp: Date.now() - 86_400_000 }
      : { reason: 'BadDeviceToken', status: 400, timestamp: null })))
      .toEqual([`started ${benPhone}`, `started ${benTablet}`]);
    expect((await admin.from('push_devices').select('token').eq('user_id', ben.id)).data)
      .toEqual([{ token: benPhone }]);
    const [first, second] = started.body.plan.times.map(({ id }: { id: string }) => id);

    // Cat is in the circle but wasn't asked.
    expect((await call(cat, plansRoute.GET)).body).toEqual({ plans: [] });
    expect((await call(cat, planRoute.GET)).body.code).toBe('plan_not_found');
    expect((await call(cat, plansRoute.POST, { ...request, times: [typed] })).body.code)
      .toBe('access_denied');

    await call(ben, timesRoute.POST, {
      timeZone: 'America/Chicago',
      times: [{ ...chosen, showing: { ...chosen.showing, date: `${year}-03-15`, id: 's2' } }],
    });
    // Read again by the other person in the plan.
    const { times } = (await call(ana, planRoute.GET)).body.plan;
    expect(times.map(({ auditorium }: { auditorium: string | null }) => auditorium))
      .toEqual(['Auditorium 11', null, '4']);
    const third = times[2].id;
    lookUpShowtimes.mockClear();
    await call(ana, answerRoute.PUT, { notThisTime: false, timeIds: [first, second] });
    const answered = await call(ben, answerRoute.PUT, { notThisTime: false, timeIds: [second, third] });
    expect(answered.body.plan.people).toMatchObject([{ answer: 'times' }, { answer: 'times' }]);
    expect(answered.body.plan.times.map(({ markedBy }: { markedBy: string[] }) => markedBy.length))
      .toEqual([1, 2, 1]);
    // Nothing is picked yet.
    for (const person of people) expect(await showingsOf(person)).toEqual([]);

    expect((await call(ben, pickRoute.PUT, { timeId: third })).body.code).toBe('access_denied');
    const picked = (await call(ana, pickRoute.PUT, { timeId: second })).body.plan;
    expect(picked.pickedTimeId).toBe(second);
    expect(goingOf(picked)).toEqual([['Ana', true], ['Ben', true]]);
    const [anaShowing, benShowing] = [await showingsOf(ana), await showingsOf(ben)];
    expect(anaShowing).toHaveLength(1);
    expect(anaShowing[0]).toMatch(/DTSTART:\d{8}T0[78]3000Z\r\nDTEND:.*\r\nSUMMARY:The Matrix\r\nLOCATION:The Drive-In\r\n/);
    expect(benShowing).toHaveLength(1);
    const [benUid] = benShowing[0].match(/UID:.*/)!;
    expect(anaShowing[0]).not.toContain(benUid);
    expect(await showingsOf(cat)).toEqual([]);
    expect((await call(ben, answerRoute.PUT, { notThisTime: true, timeIds: [] })).body.code)
      .toBe('time_picked');
    expect(goingOf((await call(ben, goingRoute.PUT, { going: false, timeId: second })).body.plan))
      .toEqual([['Ana', true], ['Ben', false]]);
    expect(await showingsOf(ben)).toEqual([]);
    expect(await showingsOf(ana)).toEqual(anaShowing);
    expect(goingOf((await call(ana, pickRoute.PUT, { timeId: third })).body.plan))
      .toEqual([['Ana', false], ['Ben', true]]);
    expect(await showingsOf(ana)).toEqual([]);
    const [moved] = await showingsOf(ben);
    expect(moved).toContain(benUid);
    expect(moved).toContain(`DTSTART:${year}0316T000000Z\r\nDTEND:${year}0316T021600Z`);
    // With the chosen showing picked, its format, link and credit are there.
    await call(ana, pickRoute.PUT, { timeId: first });
    expect((await showingsOf(ana))[0]).toContain('LOCATION:Malco Paradiso\\, Memphis\r\nDESCRIPTION:IMAX\\n\\nTickets: https://go.api-cinema.com/c/x\\n\\nShowtimes from API Cinéma');
    expect(await showingsOf(ben)).toEqual([]);
    await call(ana, pickRoute.PUT, { timeId: third });
    expect(await showingsOf(ben)).toEqual([moved]);
    expect((await call(ana, goingRoute.PUT, { going: true, timeId: second })).body.code)
      .toBe('picked_time_changed');
    expect((await call(ben, plansRoute.GET)).body.plans).toHaveLength(1);
    // All that happened since the start.
    expect(await pushesSent()).toEqual([
      `answered ${anaPhone}`, ...Array(3).fill(`changed ${benPhone}`), `picked ${benPhone}`,
    ]);

    // Ana leaves, so Ben has been in the circle longest and manages it.
    await call(ana, goingRoute.PUT, { going: true, timeId: third });
    expect(await showingsOf(ana)).toHaveLength(1);
    expect((await call(ana, meRoute.DELETE)).status).toBe(204);
    expect(await showingsOf(ana)).toEqual([]);
    expect(await showingsOf(ben)).toEqual([moved]);
    expect((await call(ana, planRoute.GET)).body.code).toBe('plan_not_found');
    expect((await call(ben, planRoute.GET)).body.plan)
      .toMatchObject({ canManage: true, people: [{ name: 'Ben' }], startedBy: null });
    expect((await call(ben, planRoute.DELETE)).status).toBe(204);
    expect(await showingsOf(ben)).toEqual([]);
    expect((await call(ben, plansRoute.GET)).body).toEqual({ plans: [] });
    // Nobody is left in the plan to tell.
    expect(await pushesSent()).toEqual([]);

    // Ben asks Cat, who leaves before the server gets to sending.
    const { circle: { members } } = (await call(ben, circleRoute.GET)).body;
    await call(ben, plansRoute.POST, {
      ...request, memberIds: [members[1].id], times: [typed],
    });
    expect((await call(cat, meRoute.DELETE)).status).toBe(204);
    expect(await pushesSent()).toEqual([]);
    expect(answers).not.toContain(catPhone);
    expect(lookUpShowtimes).not.toHaveBeenCalled();
  }, 60_000);

  it('plans in two circles at once, each with its own people (MOV-693)', async () => {
    const [ana, ben, cat] = people;
    for (const person of people) await call(person, meRoute.DELETE);
    const link = async (circleId: string) => {
      const { body } = await call(ana, (request) =>
        namedInviteRoute.POST(request, { params: Promise.resolve({ circleId }) }));
      return new URL(body.inviteUrl).pathname.split('/').pop();
    };
    const start = async (name: string, memberName: string) =>
      (await call(ana, circlesRoute.POST, { memberName, name })).body.circle.id as string;
    const [club, family] = [await start('Film club', 'Ana'), await start('Family', 'Mum')];
    const joinBy = async (person: Person, circleId: string, memberName: string) =>
      (await call(person, joinAnotherRoute.POST, { memberName, token: await link(circleId) })).body.circle;
    const benInClub = (await joinBy(ben, club, 'Ben')).members[1].id;
    await joinBy(ben, family, 'Benjamin');
    const [mum, benjamin, catId] = (await joinBy(cat, family, 'Cat')).members.map(({ id }: { id: string }) => id);

    const year = new Date().getUTCFullYear() + 1;
    const planIds = [randomUUID(), randomUUID()];
    const on = (id: string, handler: Handler): Handler => (request) =>
      handler(request, { params: Promise.resolve({ planId: id }) });
    const ask = (id: string, memberIds: string[], theaterName: string) => call(ana, plansRoute.POST, {
      id, memberIds, timeZone: 'America/Chicago', times: [{ startsAt: `${year}-04-10T19:00`, theaterName }], tmdbId,
    });

    expect(await ask(planIds[1], [benInClub, catId], 'Family Theater'))
      .toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
    expect((await call(ana, plansRoute.GET)).body).toEqual({ plans: [] });
    const first = (await ask(planIds[0], [benInClub], 'Club Theater')).body.plan;
    const second = (await ask(planIds[1], [benjamin, catId], 'Family Theater')).body.plan;
    expect(first).toMatchObject({ circle: { id: club, name: 'Film club' }, people: [{ name: 'Ana' }, { name: 'Ben' }] });
    expect(second).toMatchObject({
      canManage: true,
      circle: { id: family, name: 'Family' },
      people: [{ id: mum, isYou: true, name: 'Mum' }, { name: 'Benjamin' }, { name: 'Cat' }],
      startedBy: mum,
    });

    for (const [plan, going] of [[first, [ana, ben]], [second, [ben, cat]]] as const) {
      const timeIds = [plan.times[0].id];
      for (const person of going) {
        expect((await call(person, on(plan.id, answerRoute.PUT), { notThisTime: false, timeIds })).status).toBe(200);
      }
      expect((await call(ana, on(plan.id, pickRoute.PUT), { timeId: timeIds[0] })).status).toBe(200);
    }
    // Everyone's feed has the picked times they are going to, from both circles, and no others.
    const theatersOf = async (person: Person) =>
      (await showingsOf(person)).map((event) => /LOCATION:(\w+)/.exec(event)![1]).sort();
    expect(await theatersOf(ana)).toEqual(['Club']);
    expect(await theatersOf(ben)).toEqual(['Club', 'Family']);
    expect(await theatersOf(cat)).toEqual(['Family']);
    expect((await call(ben, plansRoute.GET)).body.plans.map((plan: {
      circle: { name: string }; people: Array<{ isYou: boolean; name: string }>;
    }) => [plan.circle.name, plan.people.find(({ isYou }) => isYou)?.name]).sort())
      .toEqual([['Family', 'Benjamin'], ['Film club', 'Ben']]);

    push.after.mockClear();
    for (const id of planIds) expect((await call(ana, on(id, planRoute.DELETE))).status).toBe(204);
    expect(await theatersOf(ben)).toEqual([]);
    push.after.mockClear();
  }, 60_000);
});
