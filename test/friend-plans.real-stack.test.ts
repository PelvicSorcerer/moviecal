/**
 * MOV-643: movie plans, called the way a signed-in person's client can.
 *
 * Two people acting at the same moment is tested with one transaction held open
 * by psql, as in friend-circles.real-stack.test.ts, so the order is certain.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!new Set([
  'http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321',
]).has((url ?? '').replace(/\/$/, ''))) {
  throw new Error('MOV-643 real-stack tests require local Supabase.');
}

const PSQL_ARGS = [
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1',
];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type Client = ReturnType<typeof createClient<Database>>;
type User = { id: string; client: Client; memberId: string };
type NewTime = Database['public']['Functions']['add_friend_plan_times']['Args']['new_times'][number];

const DENIED = '42501';
const INVALID = '22023';
const TOO_MANY = 'MC003';
const PICKED = 'MC004';
const NOT_PICKED = 'MC005';
const TRY_AGAIN = '55P03';

const users = new Set<string>();
let movie: number;

async function makeUser(): Promise<User> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov643-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  users.add(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { id, client, memberId: '' };
}

const deleteAccount = async (user: User) => (await admin.auth.admin.deleteUser(user.id)).error;

/** The value a call returned. Fails the test if it was refused. */
async function ok<T>(call: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  expect(error).toBeNull();
  return data;
}

/** The error code of a call that must be refused. */
async function refusal(call: PromiseLike<{ error: { code: string } | null }>) {
  const { error } = await call;
  expect(error).not.toBeNull();
  return error!.code;
}

/** New people in one circle, who joined in this order. The first is in charge. */
async function makeCircle(count: number) {
  const people = await Promise.all(Array.from({ length: count }, makeUser));
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  await ok(people[0].client.rpc('create_friend_circle', { circle_name: 'Movie night', member_name: 'One' }));
  await ok(people[0].client.rpc('rotate_friend_circle_invite_link', { new_token_hash: hash }));
  for (const person of people.slice(1)) {
    await ok(person.client.rpc('join_friend_circle', { invite_token_hash: hash, member_name: 'Friend' }));
  }
  for (const person of people) {
    person.memberId = (await ok(admin.from('friend_circle_members')
      .select('id').eq('user_id', person.id).single()))!.id;
  }
  return people;
}

const at = (starts_at_local: string, more: Partial<NewTime> = {}): NewTime =>
  ({ theater_name: 'Malco Downtown', starts_at_local, time_zone: 'America/Chicago', ...more });
const FRIDAY = at('2027-01-01T19:00');
const SATURDAY = at('2027-01-02T14:10');

const startPlan = (user: User, asked: User[], times: NewTime[] = [FRIDAY, SATURDAY], id = randomUUID()) =>
  user.client.rpc('start_friend_plan', {
    asked_member_ids: asked.map((person) => person.memberId),
    new_plan_id: id,
    new_times: times,
    target_movie_id: movie,
  });
const addTimes = (user: User, plan: string, new_times: NewTime[]) =>
  user.client.rpc('add_friend_plan_times', { new_times, target_plan_id: plan });
const answer = (user: User, plan: string, marked_time_ids: string[], not_this_time = false) =>
  user.client.rpc('answer_friend_plan', { marked_time_ids, not_this_time, target_plan_id: plan });
const pick = (user: User, plan: string, time: string) =>
  user.client.rpc('pick_friend_plan_time', { target_plan_id: plan, target_time_id: time });
const setGoing = (user: User, plan: string, time: string, is_going: boolean) =>
  user.client.rpc('set_friend_plan_going', { is_going, target_plan_id: plan, target_time_id: time });
const cancel = (user: User, plan: string) =>
  user.client.rpc('cancel_friend_plan', { target_plan_id: plan });
const leave = (user: User) => user.client.rpc('leave_friend_circle');

async function makePlan(starter: User, ...asked: User[]) {
  const plan = randomUUID();
  const [friday, saturday] = (await ok(startPlan(starter, asked, undefined, plan)))!;
  return { plan, friday, saturday };
}

/** Everything stored about a plan, with people as positions in the list given. */
async function stateOf(plan: string, people: User[]) {
  const nameOf = (id: string | null) => people.findIndex((person) => person.memberId === id);
  const row = await ok(admin.from('friend_plans').select().eq('id', plan).maybeSingle());
  const inPlan = (await ok(admin.from('friend_plan_people').select().eq('plan_id', plan)))!;
  const marks = (await ok(admin.from('friend_plan_marks').select().eq('plan_id', plan)))!;
  const times = (await ok(admin.from('friend_plan_times').select().eq('plan_id', plan)))!;
  const markedBy = (time: string) => marks
    .filter((mark) => mark.time_id === time).map((mark) => nameOf(mark.member_id)).sort();
  const listed = inPlan.map((person) => ({ ...person, who: nameOf(person.member_id) }))
    .sort((a, b) => a.who - b.who);
  return {
    answers: Object.fromEntries(listed.map((person) => [person.who, person.answer])),
    going: listed.filter((person) => person.going).map((person) => person.who),
    markedBy,
    picked: row?.picked_time_id ?? null,
    row,
    starter: row?.started_by ? nameOf(row.started_by) : null,
    times,
  };
}

const TABLES = ['friend_plans', 'friend_plan_people', 'friend_plan_times', 'friend_plan_marks'] as const;

/** How many rows of a plan a client can read, table by table. */
async function readable(client: Client, plan: string) {
  const counts = [];
  for (const table of TABLES) {
    const column = table === 'friend_plans' ? 'id' : 'plan_id';
    counts.push((await ok(client.from(table).select('*').eq(column as 'id', plan)))!.length);
  }
  return counts;
}

/** Runs statements and keeps their transaction open until commit() is called. */
async function openTransaction(statements: string) {
  const child = spawn('psql', PSQL_ARGS);
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const closed = new Promise<number | null>((resolve) => { child.on('close', resolve); });
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.includes('ready')) resolve();
    });
    child.on('close', () => reject(new Error(`psql ended early: ${stderr}`)));
  });
  child.stdin.write(`begin;\nselect 'pid=' || pg_backend_pid();\n${statements};\n\\echo ready\n`);
  await ready;
  const pid = /pid=(\d+)/.exec(stdout)![1];
  return {
    /** Resolves once a call is waiting for this transaction. */
    async blocks() {
      await expect.poll(() => spawnSync('psql', PSQL_ARGS, {
        encoding: 'utf8',
        input: `select count(*) from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid));`,
      }).stdout.trim(), { timeout: 5_000, interval: 50 }).toBe('1');
    },
    async commit() {
      child.stdin.end('commit;\n');
      expect(await closed, stderr).toBe(0);
    },
  };
}

/** Statements run as a signed-in person, inside openTransaction(). */
const actingAs = (user: User, call: string) => `
  select set_config('request.jwt.claims', '{"sub":"${user.id}","role":"authenticated"}', true);
  set local role authenticated;
  select public.${call}`;

/** Starts a call now, so that it can be left waiting. */
const start = <T>(call: PromiseLike<T>) => Promise.resolve(call);

describe('movie plans — real database', () => {
  beforeAll(async () => {
    if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
    movie = (await ok(admin.from('movies').insert({
      tmdb_id: 1_500_000_000 + randomInt(100_000_000), title: 'MOV-643', release_date: '2027-01-01',
    }).select('id').single()))!.id;
  });

  afterAll(async () => {
    for (const id of users) await admin.auth.admin.deleteUser(id);
    await admin.from('movies').delete().eq('id', movie);
  }, 60_000);

  it('starts a plan with people in the circle only, and once however often it is sent', async () => {
    const people = await makeCircle(3);
    const [ana, ben, cat] = people;
    const [outsider] = await makeCircle(1);
    const loner = await makeUser();
    const plan = randomUUID();

    for (const asked of [[], [ana], [outsider], [ben, outsider], [{ ...ben, memberId: randomUUID() }]]) {
      expect(await refusal(startPlan(ana, asked, undefined, plan))).toBe(INVALID);
    }
    expect(await refusal(startPlan(ana, [ben], [], plan))).toBe(INVALID);
    expect(await refusal(startPlan(loner, [ben], undefined, plan))).toBe(DENIED);
    expect(await refusal(ana.client.rpc('start_friend_plan', {
      asked_member_ids: [ben.memberId], new_plan_id: plan, new_times: [FRIDAY], target_movie_id: -1,
    }))).toBe(INVALID);
    expect((await stateOf(plan, people)).row).toBeNull();

    const ids = await ok(startPlan(ana, [ben, ben, ana], undefined, plan));
    expect(ids).toHaveLength(2);
    expect(await ok(startPlan(ana, [ben], undefined, plan))).toEqual(ids);
    const state = await stateOf(plan, people);
    expect(state).toMatchObject({ answers: { 0: 'none', 1: 'none' }, going: [], picked: null, starter: 0 });
    expect(state.times).toHaveLength(2);
    // Nobody else can use its id, whether or not they are in it.
    for (const user of [ben, cat]) expect(await refusal(startPlan(user, [ana], undefined, plan))).toBe(DENIED);
  }, 60_000);

  it('keeps a time once, tidies it, and refuses bad ones', async () => {
    const people = await makeCircle(2);
    const [ana, ben] = people;
    const { plan, friday } = await makePlan(ana, ben);
    const imax = at('2027-01-01T19:00', { format: 'IMAX' });

    const added = await ok(addTimes(ben, plan, [
      at('2027-01-01T19:00', { theater_name: '  malco   DOWNTOWN ', city: 'Memphis', format: ' ' }),
      imax, imax, at('2027-01-01T19:00', { theater_name: 'Paradiso' }),
    ]));
    expect(added![0]).toBe(friday);
    expect(added![2]).toBe(added![1]);
    const { times } = await stateOf(plan, people);
    expect(times).toHaveLength(4);
    expect(times.find((time) => time.id === friday)).toMatchObject({
      booking_url: null, city: null, format: null, source: null, starts_at_local: '2027-01-01T19:00:00',
      theater_name: 'Malco Downtown', tickets_url: null, time_zone: 'America/Chicago',
    });

    for (const bad of [
      at('2027-02-30T19:00'), at('2027-01-01'), at('2027-01-01T19:00-06:00'), at('2027-01-01T19:00Z'), at(''),
      at('2027-01-01T19:00', { theater_name: ' ' }), at('2027-01-01T19:00', { theater_name: 'x'.repeat(121) }),
      at('2027-01-01T19:00', { city: 'x'.repeat(81) }), at('2027-01-01T19:00', { format: 'x'.repeat(81) }),
      at('2027-01-01T19:00', { time_zone: 'America/Nowhere' }), at('2027-01-01T19:00', { time_zone: 'ABC5' }),
      { ...FRIDAY, booking_url: 'https://example.com' }, { ...FRIDAY, source: 'amc' }, null, 'soon',
    ]) {
      expect(await refusal(addTimes(ben, plan, [bad as NewTime])), JSON.stringify(bad)).toBe(INVALID);
    }
    for (const bad of [[], {}, null]) expect(await refusal(addTimes(ben, plan, bad as never))).toBe(INVALID);

    // 50 at most, and a request that goes over adds none of its times.
    const many = Array.from({ length: 47 }, (_, minute) => at(`2027-01-03T10:${String(minute).padStart(2, '0')}`));
    expect(await refusal(addTimes(ben, plan, many))).toBe(TOO_MANY);
    expect((await stateOf(plan, people)).times).toHaveLength(4);
    await ok(addTimes(ben, plan, many.slice(1)));
    await ok(addTimes(ben, plan, [FRIDAY]));
    expect(await refusal(addTimes(ben, plan, [many[0]]))).toBe(TOO_MANY);
  }, 60_000);

  it('takes links from the server only, and never without a source', async () => {
    const [ana, ben] = await makeCircle(2);
    const { friday } = await makePlan(ana, ben);
    const save = (values: { booking_url?: string; source?: string; tickets_url?: string }, client = admin) =>
      client.from('friend_plan_times').update(values).eq('id', friday);

    expect(await refusal(save({ booking_url: 'https://example.com', source: 'amc' }, ana.client))).toBe(DENIED);
    expect(await refusal(save({ booking_url: 'https://example.com' }))).toBe('23514');
    expect(await refusal(save({ source: 'amc', tickets_url: 'javascript:alert(1)' }))).toBe('23514');
    await ok(save({ booking_url: 'https://example.com', source: 'amc' }));
  }, 60_000);

  it('replaces an answer as a whole', async () => {
    const people = await makeCircle(3);
    const [ana, ben, cat] = people;
    const { plan, friday, saturday } = await makePlan(ana, ben, cat);
    const other = await makePlan(ana, ben);

    for (let repeat = 0; repeat < 2; repeat += 1) await ok(answer(ben, plan, [friday, saturday, friday]));
    await ok(answer(cat, plan, [friday]));
    let state = await stateOf(plan, people);
    expect(state.answers).toEqual({ 0: 'none', 1: 'times', 2: 'times' });
    expect([state.markedBy(friday), state.markedBy(saturday)]).toEqual([[1, 2], [1]]);

    // Refused as a whole: a time of another plan, or both answers at once.
    expect(await refusal(answer(ben, plan, [saturday, other.friday]))).toBe(INVALID);
    expect(await refusal(answer(ben, plan, [randomUUID()]))).toBe(INVALID);
    expect(await refusal(answer(ben, plan, [friday], true))).toBe(INVALID);
    expect(await refusal(answer(ben, plan, [], null as never))).toBe(INVALID);
    expect((await stateOf(plan, people)).markedBy(friday)).toEqual([1, 2]);

    await ok(answer(ben, plan, [], true));
    await ok(answer(cat, plan, []));
    state = await stateOf(plan, people);
    expect(state.answers).toEqual({ 0: 'none', 1: 'not_this_time', 2: 'none' });
    expect([state.markedBy(friday), state.markedBy(saturday)]).toEqual([[], []]);
    await ok(answer(ben, plan, [saturday]));
    expect((await stateOf(plan, people)).answers[1]).toBe('times');
  }, 60_000);

  it('picks with exactly those who marked the time, and starts again when it changes', async () => {
    const people = await makeCircle(4);
    const [ana, ben, cat, dan] = people;
    const { plan, friday, saturday } = await makePlan(ana, ben, cat, dan);
    await ok(answer(ana, plan, [saturday]));
    await ok(answer(ben, plan, [friday, saturday]));
    await ok(answer(cat, plan, [friday]));
    await ok(answer(dan, plan, [], true));
    const going = async () => (await stateOf(plan, people)).going;

    expect(await refusal(setGoing(ben, plan, friday, true))).toBe(NOT_PICKED);
    expect(await refusal(pick(ana, plan, randomUUID()))).toBe(INVALID);
    expect(await refusal(pick(ana, plan, null as never))).toBe(INVALID);
    await ok(pick(ana, plan, friday));
    expect(await stateOf(plan, people)).toMatchObject({ going: [1, 2], picked: friday });

    // Marks are closed. Going isn't, whatever the person answered.
    for (const user of [ben, dan]) expect(await refusal(answer(user, plan, [saturday]))).toBe(PICKED);
    await ok(setGoing(ben, plan, friday, false));
    await ok(setGoing(dan, plan, friday, true));
    expect(await refusal(setGoing(ben, plan, friday, null as never))).toBe(INVALID);
    expect(await going()).toEqual([2, 3]);
    await ok(pick(ana, plan, friday));
    expect(await going()).toEqual([2, 3]);

    await ok(pick(ana, plan, saturday));
    expect(await going()).toEqual([0, 1]);
    // Someone who still sees Friday doesn't answer for Saturday.
    expect(await refusal(setGoing(cat, plan, friday, true))).toBe(NOT_PICKED);
    const [late] = (await ok(addTimes(cat, plan, [at('2027-01-03T20:00')])))!;
    await ok(pick(ana, plan, late));
    expect(await going()).toEqual([]);
    await ok(pick(ana, plan, friday));
    expect(await going()).toEqual([1, 2]);
  }, 60_000);

  it('lets only people in the plan see it, and only its starter manage it', async () => {
    const people = await makeCircle(3);
    const [ana, ben, cat] = people;
    const [outsider] = await makeCircle(1);
    const anon = { ...ana, client: createClient<Database>(url, anonKey, options) };
    // Ana is in charge of the circle, and not asked.
    const { plan, friday } = await makePlan(ben, cat);
    await ok(answer(cat, plan, [friday]));

    for (const user of [ben, cat]) expect(await readable(user.client, plan)).toEqual([1, 2, 2, 1]);
    for (const user of [ana, outsider]) expect(await readable(user.client, plan)).toEqual([0, 0, 0, 0]);

    // The same refusal for a plan that isn't there.
    for (const [user, id] of [[ana, plan], [outsider, plan], [ben, randomUUID()], [anon, plan]] as const) {
      for (const call of [
        addTimes(user, id, [SATURDAY]), answer(user, id, [friday]), pick(user, id, friday),
        setGoing(user, id, friday, true), cancel(user, id),
      ]) expect(await refusal(call)).toBe(DENIED);
    }
    for (const call of [pick(cat, plan, friday), cancel(cat, plan)]) expect(await refusal(call)).toBe(DENIED);
    expect(await refusal(startPlan(anon, [ben]))).toBe(DENIED);
    expect(await refusal(startPlan({ ...ana, client: admin }, [ben]))).toBe(DENIED);

    for (const table of TABLES) {
      const column = table === 'friend_plans' ? 'id' : 'plan_id';
      expect(await refusal(anon.client.from(table).select('*'))).toBe(DENIED);
      expect(await refusal(ben.client.from(table).insert({} as never))).toBe(DENIED);
      expect(await refusal(ben.client.from(table).update({ [column]: plan } as never).eq(column as 'id', plan)))
        .toBe(DENIED);
      expect(await refusal(ben.client.from(table).delete().eq(column as 'id', plan))).toBe(DENIED);
    }
    for (const [helper, args] of [
      ['lock_friend_plan', { target_plan_id: plan, to_manage: false }],
      ['insert_friend_plan_times', { new_times: [SATURDAY], target_plan_id: plan }],
    ] as const) expect(await refusal(ben.client.rpc(helper as never, args as never))).toBe(DENIED);
    expect(await stateOf(plan, people)).toMatchObject({ answers: { 1: 'none', 2: 'times' }, picked: null });

    await ok(cancel(ben, plan));
    const gone = await stateOf(plan, people);
    expect([gone.row, gone.times, gone.answers]).toEqual([null, [], {}]);
    expect(await refusal(cancel(ben, plan))).toBe(DENIED);
  }, 60_000);

  it.each(['leaves', 'is removed', 'deletes their account'])('clears someone who %s from every plan', async (how) => {
    const people = await makeCircle(3);
    const [ana, ben, cat] = people;
    const started = await makePlan(ben, cat);
    const asked = await makePlan(ana, ben, cat);
    await ok(addTimes(ben, asked.plan, [at('2027-01-03T20:00')]));
    for (const { plan, friday } of [started, asked]) {
      for (const user of [ben, cat]) await ok(answer(user, plan, [friday]));
    }
    await ok(pick(ben, started.plan, started.friday));

    if (how === 'leaves') await ok(leave(ben));
    else if (how === 'is removed') {
      expect(await ok(ana.client.rpc('remove_friend_circle_member', { target_member_id: ben.memberId }))).toBe(true);
    } else expect(await deleteAccount(ben)).toBeNull();

    const kept = await stateOf(started.plan, people);
    expect(kept).toMatchObject({ answers: { 2: 'times' }, going: [2], picked: started.friday, starter: null });
    const other = await stateOf(asked.plan, people);
    expect(other).toMatchObject({ answers: { 0: 'none', 2: 'times' }, starter: 0 });
    expect(other.markedBy(asked.friday)).toEqual([2]);
    expect(other.times).toHaveLength(3);
    if (how !== 'deletes their account') expect(await readable(ben.client, started.plan)).toEqual([0, 0, 0, 0]);

    // Ana, in charge, now sees and manages the plan Ben started. Cat still doesn't.
    expect(await readable(ana.client, started.plan)).toEqual([1, 1, 2, 1]);
    expect(await refusal(pick(cat, started.plan, started.saturday))).toBe(DENIED);
    expect(await refusal(setGoing(ana, started.plan, started.friday, true))).toBe(DENIED);
    await ok(pick(ana, started.plan, started.saturday));
    expect((await stateOf(started.plan, people)).going).toEqual([]);
    await ok(cancel(ana, started.plan));
    expect((await stateOf(started.plan, people)).row).toBeNull();

    // A circle that ends takes its plans with it.
    await ok(leave(ana));
    await ok(leave(cat));
    const ended = await stateOf(asked.plan, people);
    expect([ended.row, ended.times]).toEqual([null, []]);
  }, 60_000);

  describe.skipIf(!hasPsql)('at the same moment', () => {
    it('counts a mark made just before the pick, and refuses one made just after', async () => {
      const people = await makeCircle(3);
      const [ana, ben, cat] = people;
      const { plan, friday } = await makePlan(ana, ben, cat);
      const marking = await openTransaction(actingAs(ben, `answer_friend_plan('${plan}', '{${friday}}', false)`));
      const picking = start(pick(ana, plan, friday));
      await marking.blocks();
      await marking.commit();
      await ok(picking);
      expect((await stateOf(plan, people)).going).toEqual([1]);

      const second = await makePlan(ana, ben, cat);
      const open = await openTransaction(actingAs(ana, `pick_friend_plan_time('${second.plan}', '${second.friday}')`));
      const late = start(answer(cat, second.plan, [second.friday]));
      await open.blocks();
      await open.commit();
      expect(await refusal(late)).toBe(PICKED);
      expect(await stateOf(second.plan, people)).toMatchObject({ answers: { 2: 'none' }, going: [] });
    }, 60_000);

    it('makes one plan of the same request sent twice at once', async () => {
      const people = await makeCircle(2);
      const [ana, ben] = people;
      const plan = randomUUID();
      const open = await openTransaction(actingAs(ana, `start_friend_plan('${plan}', ${movie}, '{${ben.memberId}}',
        '${JSON.stringify([FRIDAY, SATURDAY])}')`));
      const again = start(startPlan(ana, [ben], undefined, plan));
      await open.blocks();
      await open.commit();
      const { times } = await stateOf(plan, people);
      expect(times).toHaveLength(2);
      expect((await ok(again))!.sort()).toEqual(times.map((time) => time.id).sort());
    }, 60_000);

    it('asks nobody who left while the plan was being started', async () => {
      const [ana, ben] = await makeCircle(2);
      const open = await openTransaction(actingAs(ben, 'leave_friend_circle()'));
      const starting = start(startPlan(ana, [ben]));
      await open.blocks();
      await open.commit();
      expect(await refusal(starting)).toBe(INVALID);
    }, 60_000);

    it.each(['answers', 'is asked'])('clears someone who %s as they leave', async (how) => {
      const people = await makeCircle(2);
      const [ana, ben] = people;
      const made = await makePlan(ana, ben);
      const plan = how === 'answers' ? made.plan : randomUUID();
      const open = await openTransaction(how === 'answers'
        ? actingAs(ben, `answer_friend_plan('${plan}', '{${made.friday}}', false)`)
        : actingAs(ana, `start_friend_plan('${plan}', ${movie}, '{${ben.memberId}}', '${JSON.stringify([FRIDAY])}')`));
      const leaving = start(leave(ben));
      await open.blocks();
      await open.commit();
      expect(await ok(leaving)).toBe(true);
      const state = await stateOf(plan, people);
      expect(state.answers).toEqual({ 0: 'none' });
      expect(state.times.flatMap((time) => state.markedBy(time.id))).toEqual([]);
    }, 60_000);

    it('never makes an account deletion fail: the plan gives way', async () => {
      const people = await makeCircle(3);
      const [ana, ben, cat] = people;
      const [circle] = (await ok(ana.client.from('friend_circles').select('id')))!;
      const { plan, friday } = await makePlan(ana, ben, cat);

      // The deletion has cleared Ben from the plan and now waits for the circle, so
      // anything that held the plan and waited for Ben's row could deadlock with it.
      const holding = await openTransaction(`select 1 from public.friend_circles where id = '${circle.id}' for update`);
      const deleting = start(deleteAccount(ben));
      await holding.blocks();
      expect(await refusal(pick(ana, plan, friday))).toBe(TRY_AGAIN);
      expect(await refusal(cancel(ana, plan))).toBe(TRY_AGAIN);
      await ok(answer(cat, plan, [friday]));
      await holding.commit();
      expect(await deleting).toBeNull();

      await ok(pick(ana, plan, friday));
      expect(await stateOf(plan, people)).toMatchObject({ answers: { 0: 'none', 2: 'times' }, going: [2] });
    }, 60_000);

    it('refuses the starter who left while they waited, and lets the person in charge pick', async () => {
      const people = await makeCircle(3);
      const [ana, ben, cat] = people;
      const { plan, friday } = await makePlan(ben, cat);
      const open = await openTransaction(actingAs(ben, 'leave_friend_circle()'));
      const picking = start(pick(ben, plan, friday));
      await open.blocks();
      await open.commit();
      expect(await refusal(picking)).toBe(DENIED);
      await ok(pick(ana, plan, friday));
      expect((await stateOf(plan, people)).picked).toBe(friday);
    }, 60_000);
  });
});
