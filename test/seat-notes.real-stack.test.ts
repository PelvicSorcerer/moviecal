/**
 * MOV-792: who can read and change a person's seat notes, straight at the database.
 *
 * `ana` and `ben` share a list, a friends circle and a movie plan, which is where a
 * note would be most likely to leak. The server can't read notes either, so what is
 * stored is checked as the person it belongs to. The auditorium of a plan's time is
 * tested with the plans, in `friend-circles.real-stack.test.ts`.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { createHash, randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-792 real-stack tests require local Supabase.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const connect = () => createClient<Database>(url, anonKey, options);
type Person = { client: ReturnType<typeof connect>; id: string };
type Note = Database['public']['Tables']['seat_notes']['Insert'];

const DENIED = '42501';
const DUPLICATE = '23505';
const INVALID = '23514';
const FULL = 'MC014';
const LIMIT = 200;

const people: Person[] = [];

async function makePerson(): Promise<Person> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov792-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const person = { client: connect(), id: created.data.user!.id };
  people.push(person); // cleanup covers partial setup
  expect((await person.client.auth.signInWithPassword(credentials)).error).toBeNull();
  return person;
}

const noteOf = ({ id }: Person, more: Partial<Note> = {}): Note => ({
  auditorium: '11', rows: 'F, G', theater_id: 'api-cinema-1', theater_name: 'Malco Razorback', user_id: id, ...more,
});
const add = (person: Person, more?: Partial<Note>) => person.client.from('seat_notes').insert(noteOf(person, more));
const codeOf = async (call: PromiseLike<{ error: { code: string } | null }>) => (await call).error?.code;

async function stored({ client }: Person) {
  const { data, error } = await client.from('seat_notes').select().order('theater_id').order('auditorium');
  expect(error).toBeNull();
  return data!;
}

describe('seat notes — real database', () => {
  let ana: Person;
  let ben: Person;
  let listId = '';
  let circleId = '';
  let movieId = 0;

  beforeAll(async () => {
    [ana, ben] = [await makePerson(), await makePerson()];

    const list = await admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-792 probe', owner_user_id: ana.id }).select('id').single();
    expect(list.error).toBeNull();
    listId = list.data!.id;
    expect((await admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(), role: 'editor', user_id: ben.id, watchlist_id: listId,
    })).error).toBeNull();

    const circle = await ana.client.rpc('create_friend_circle', { circle_name: 'MOV-792 probe', member_name: 'Ana' });
    expect(circle.error).toBeNull();
    circleId = circle.data!;
    const hash = createHash('sha256').update(randomUUID()).digest('hex');
    expect((await ana.client.rpc('rotate_friend_circle_invite_link', { new_token_hash: hash })).error).toBeNull();
    expect((await ben.client.rpc('join_friend_circle', { invite_token_hash: hash, member_name: 'Ben' })).data)
      .toHaveLength(1);

    const movie = await admin.from('movies').insert({
      raw_json: {}, title: 'MOV-792 probe', tmdb_id: randomInt(1_000_000_000, 2_000_000_000),
    }).select('id').single();
    expect(movie.error).toBeNull();
    movieId = movie.data!.id;
    const member = await admin.from('friend_circle_members').select('id').eq('user_id', ben.id).single();
    expect((await ana.client.rpc('start_friend_plan', {
      asked_member_ids: [member.data!.id],
      new_plan_id: randomUUID(),
      new_times: [{ starts_at_local: '2027-01-08T19:00', theater_name: 'Malco Razorback', time_zone: 'America/Chicago' }],
      target_movie_id: movieId,
    })).error).toBeNull();
    expect((await ben.client.from('friend_plans').select('id')).data).toHaveLength(1);
  }, 60_000);

  beforeEach(async () => {
    for (const { client, id } of [ana, ben]) {
      expect((await client.from('seat_notes').delete().eq('user_id', id)).error).toBeNull();
    }
  });

  afterAll(async () => {
    if (circleId) await admin.from('friend_circles').delete().eq('id', circleId);
    if (listId) await admin.from('watchlists').delete().eq('id', listId);
    if (movieId) await admin.from('movies').delete().eq('id', movieId);
    for (const { id } of people) await admin.auth.admin.deleteUser(id);
  }, 60_000);

  it('can be saved, changed and removed by the person they belong to', async () => {
    expect(await codeOf(add(ana, { best_row: 'F', layout: 'Two aisles.\nA gap in row C.' }))).toBeUndefined();
    expect(await codeOf(add(ana, { auditorium: '12', rows: 'E' }))).toBeUndefined();
    const [first, second] = await stored(ana);
    expect(first).toEqual({ ...noteOf(ana), best_row: 'F', id: first.id, layout: 'Two aisles.\nA gap in row C.' });
    expect(second).toMatchObject({ auditorium: '12', best_row: null, layout: null, rows: 'E' });

    const change = { auditorium: '14', best_row: null, layout: null, rows: 'H', theater_id: 'amc-7', theater_name: 'AMC' };
    expect(await codeOf(ana.client.from('seat_notes').update(change).eq('id', first.id))).toBeUndefined();
    expect(await stored(ana)).toEqual([{ ...first, ...change }, second]);

    expect(await codeOf(ana.client.from('seat_notes').delete().eq('id', first.id))).toBeUndefined();
    expect(await stored(ana)).toEqual([second]);
  });

  it('are out of reach for someone on the same list, in the same circle and in the same plan', async () => {
    await add(ana);
    await add(ben, { rows: 'B' });
    const [[anas], [bens]] = [await stored(ana), await stored(ben)];
    expect([anas.user_id, bens.user_id]).toEqual([ana.id, ben.id]);

    const notes = () => ben.client.from('seat_notes');
    expect((await notes().select().eq('user_id', ana.id)).data).toEqual([]);
    expect((await notes().update({ rows: 'Z' }).eq('id', anas.id).select()).data).toEqual([]);
    expect((await notes().delete().eq('id', anas.id).select()).data).toEqual([]);
    expect(await codeOf(notes().insert(noteOf(ana, { auditorium: '12' })))).toBe(DENIED);
    expect(await codeOf(notes().upsert({ ...anas, rows: 'Z' }))).toBe(DENIED);
    // Nor can they hand theirs over.
    expect(await codeOf(notes().update({ user_id: ana.id } as never).eq('id', bens.id))).toBe(DENIED);

    expect([await stored(ana), await stored(ben)]).toEqual([[anas], [bens]]);
  });

  it('are out of reach for anonymous callers and for the server', async () => {
    await add(ana);
    const before = await stored(ana);

    for (const client of [connect(), admin]) {
      const notes = () => client.from('seat_notes');
      expect(await Promise.all([
        codeOf(notes().select('id')),
        codeOf(notes().insert(noteOf(ben))),
        codeOf(notes().update({ rows: 'Z' }).eq('user_id', ana.id)),
        codeOf(notes().delete().eq('user_id', ana.id)),
      ])).toEqual([DENIED, DENIED, DENIED, DENIED]);
    }
    expect(await stored(ana)).toEqual(before);
    expect(await stored(ben)).toEqual([]);
  });

  it('are one for each auditorium of a theater, whatever its capitals', async () => {
    await add(ana, { auditorium: 'IMAX 1' });
    await add(ana, { auditorium: '2' });

    expect(await codeOf(add(ana, { auditorium: 'imax 1', theater_name: 'Another name' }))).toBe(DUPLICATE);
    expect(await codeOf(ana.client.from('seat_notes').update({ auditorium: 'Imax 1' }).eq('auditorium', '2')))
      .toBe(DUPLICATE);
    expect((await stored(ana)).map((note) => note.auditorium)).toEqual(['2', 'IMAX 1']);

    // Another theater and another person can have the same one.
    expect(await codeOf(add(ana, { auditorium: 'IMAX 1', theater_id: 'api-cinema-2' }))).toBeUndefined();
    expect(await codeOf(add(ben, { auditorium: 'IMAX 1' }))).toBeUndefined();
  });

  it('hold what fits, and nothing that is empty or too long', async () => {
    const longest = {
      auditorium: 'x'.repeat(40), best_row: 'x'.repeat(40), layout: 'x'.repeat(1000),
      rows: 'x'.repeat(100), theater_id: 'x'.repeat(100), theater_name: 'x'.repeat(120),
    };
    expect(await codeOf(add(ana, longest))).toBeUndefined();

    for (const [field, text] of Object.entries(longest)) {
      for (const bad of [`${text}x`, '', ' ']) {
        expect(await codeOf(add(ana, { [field]: bad })), `${field}: ${bad.length}`).toBe(INVALID);
      }
    }
    for (const auditorium of [' 11', '11 ', 'IMAX  1', 'IMAX\n1']) {
      expect(await codeOf(add(ana, { auditorium })), JSON.stringify(auditorium)).toBe(INVALID);
    }
    for (const field of ['auditorium', 'rows', 'theater_id', 'theater_name', 'user_id']) {
      expect(await codeOf(add(ana, { [field]: null })), field).toMatch(field === 'user_id' ? /^(23502|42501)$/ : /^23502$/);
    }
    expect(await stored(ana)).toHaveLength(1);
  });

  it('stop at the limit, also when several are saved at once, and only for that person', async () => {
    const many = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, index) => noteOf(ana, { auditorium: `${prefix}${index}` }));
    const insert = (notes: Note[]) => codeOf(ana.client.from('seat_notes').insert(notes));

    expect(await insert(many(LIMIT + 1, 'a'))).toBe(FULL);
    expect(await stored(ana)).toEqual([]);
    expect(await insert(many(LIMIT - 3, 'a'))).toBeUndefined();

    const codes = await Promise.all(many(8, 'b').map((note) => insert([note])));
    expect(codes.filter((code) => code === undefined)).toHaveLength(3);
    expect(codes.filter((code) => code === FULL)).toHaveLength(5);
    expect(await stored(ana)).toHaveLength(LIMIT);

    // A full list can still change, and removing one makes room.
    expect(await codeOf(ana.client.from('seat_notes').update({ rows: 'Z' }).eq('auditorium', 'a0'))).toBeUndefined();
    expect(await codeOf(add(ben))).toBeUndefined();
    await ana.client.from('seat_notes').delete().eq('auditorium', 'a0');
    expect(await insert(many(1, 'c'))).toBeUndefined();
  }, 30_000);

  it('go with the account, and only that one', async () => {
    const leaving = await makePerson();
    await add(leaving);
    await add(ana);
    expect(await stored(leaving)).toHaveLength(1);

    expect((await admin.auth.admin.deleteUser(leaving.id)).error).toBeNull();
    // Their token still works for a while, so it would still find the note.
    expect(await stored(leaving)).toEqual([]);
    expect(await codeOf(add(leaving))).toBe('23503');
    expect(await stored(ana)).toHaveLength(1);
  });
});
