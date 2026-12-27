/**
 * MOV-661: which phones get notifications, and for whom, through the v1 route and
 * straight at the database.
 *
 * Two requests at the same moment are tested with one transaction held open by
 * psql, so the order is certain rather than likely.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DELETE, PUT } from '../src/app/api/v1/push-device/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-661 real-stack tests require local Supabase.');
}

const PSQL_ARGS = [
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1',
];
const hasPsql = spawnSync('psql', ['--version']).status === 0;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);

const connect = () => createClient<Database>(url, anonKey, options);
type Person = { client: ReturnType<typeof connect>; id: string; token: string };

const people: Person[] = [];
const newPhone = () => randomBytes(32).toString('hex');

async function makePerson(): Promise<Person> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov661-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const person = { client: connect(), id: created.data.user!.id, token: '' };
  people.push(person); // cleanup covers partial setup
  const signedIn = await person.client.auth.signInWithPassword(credentials);
  expect(signedIn.error).toBeNull();
  person.token = signedIn.data.session!.access_token;
  return person;
}

async function call(person: Person, handler: typeof PUT, phone: string) {
  const response = await handler(new Request('https://moviecal.test/api/v1/push-device', {
    body: JSON.stringify({ token: phone }),
    headers: { authorization: `Bearer ${person.token}` },
    method: handler === PUT ? 'PUT' : 'DELETE',
  }));
  return { status: response.status, text: await response.text() };
}

const done = { status: 204, text: '' };

async function phonesOf(person: Person) {
  const { data, error } = await admin.from('push_devices')
    .select('token, created_at, confirmed_at').eq('user_id', person.id).order('confirmed_at');
  expect(error).toBeNull();
  return data!;
}

const tokensOf = async (person: Person) => (await phonesOf(person)).map(({ token }) => token);

/** Runs a statement and keeps its transaction open until commit() is called. */
async function openTransaction(statement: string) {
  const child = spawn('psql', PSQL_ARGS);
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const closed = new Promise<void>((resolve) => { child.on('close', () => resolve()); });
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('ready')) resolve(); });
    child.on('close', () => reject(new Error(`psql ended early: ${stderr}`)));
  });
  child.stdin.write(`begin;\n${statement};\nselect 'ready';\n`);
  await ready;

  return async function commit() {
    child.stdin.end('commit;\n');
    await closed;
    expect(stderr).toBe('');
  };
}

/** Resolves once someone is waiting for a lock while calling this function. */
async function waitingFor(functionName: string) {
  await expect.poll(() => spawnSync('psql', PSQL_ARGS, {
    encoding: 'utf8',
    input: `select count(*) > 0 from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%${functionName}%';`,
  }).stdout.trim(), { timeout: 10_000 }).toBe('t');
}

describe('v1 push device — real database', () => {
  let ana: Person;
  let ben: Person;

  beforeAll(async () => {
    if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
    [ana, ben] = [await makePerson(), await makePerson()];
  }, 60_000);

  beforeEach(async () => {
    expect((await admin.from('push_devices').delete().in('user_id', [ana.id, ben.id])).error).toBeNull();
  });

  afterAll(async () => {
    for (const { id } of people) await admin.auth.admin.deleteUser(id);
  }, 60_000);

  it('keeps one row for a phone, and says when it was last confirmed', async () => {
    const phone = newPhone();
    expect(await call(ana, PUT, phone)).toEqual(done);
    const [first] = await phonesOf(ana);
    expect(await call(ana, PUT, phone.toUpperCase())).toEqual(done);
    const again = await phonesOf(ana);

    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ created_at: first.created_at, token: phone });
    expect(again[0].confirmed_at > first.confirmed_at).toBe(true);
  });

  it('moves a phone to whoever registers it last, and lets nobody else forget or notice it', async () => {
    const phone = newPhone();
    expect(await call(ana, PUT, phone)).toEqual(done);
    const [before] = await phonesOf(ana);

    // The same answers as for a phone that nobody has.
    expect(await call(ben, DELETE, phone)).toEqual(done);
    expect(await call(ben, DELETE, newPhone())).toEqual(done);
    expect(await tokensOf(ana)).toEqual([phone]);

    expect(await call(ben, PUT, phone)).toEqual(done);
    expect(await tokensOf(ana)).toEqual([]);
    const [after] = await phonesOf(ben);
    expect(after.token).toBe(phone);
    expect(after.created_at > before.created_at).toBe(true);

    expect(await call(ana, DELETE, phone)).toEqual(done);
    expect(await tokensOf(ben)).toEqual([phone]);
    expect(await call(ben, DELETE, phone)).toEqual(done);
    expect(await tokensOf(ben)).toEqual([]);
  });

  it('drops the phone confirmed longest ago for an 11th', async () => {
    const phones = Array.from({ length: 10 }, newPhone);
    for (const phone of phones) expect(await call(ana, PUT, phone)).toEqual(done);
    const bens = newPhone();
    await call(ben, PUT, bens);

    // The oldest is confirmed again, so the second is now the one to go.
    await call(ana, PUT, phones[0]);
    expect(await tokensOf(ana)).toHaveLength(10);
    const eleventh = newPhone();
    await call(ana, PUT, eleventh);

    expect(await tokensOf(ana)).toEqual([...phones.slice(2), phones[0], eleventh]);
    expect(await tokensOf(ben)).toEqual([bens]);
  });

  it('keeps to 10 when many phones register at once', async () => {
    const answers = await Promise.all(Array.from({ length: 16 }, () => call(ana, PUT, newPhone())));

    expect(answers).toEqual(answers.map(() => done));
    expect(await tokensOf(ana)).toHaveLength(10);
  });

  it.skipIf(!hasPsql)('gives a phone that two accounts register at once to the second only', async () => {
    const phone = newPhone();
    const commit = await openTransaction(`select public.register_push_device('${ana.id}', '${phone}')`);
    const second = call(ben, PUT, phone);
    await waitingFor('register_push_device');
    await commit();

    expect(await second).toEqual(done);
    expect(await tokensOf(ana)).toEqual([]);
    expect(await tokensOf(ben)).toEqual([phone]);
  });

  it('gives a signed-in client no way to the table or its functions', async () => {
    const phone = newPhone();
    await call(ana, PUT, phone);

    for (const client of [ana.client, connect()]) {
      const refusals = await Promise.all([
        client.from('push_devices').select('token'),
        client.from('push_devices').insert({ token: newPhone(), user_id: ana.id }),
        client.from('push_devices').update({ confirmed_at: '2030-01-01' }).eq('user_id', ana.id),
        client.from('push_devices').delete().eq('user_id', ana.id),
        client.rpc('register_push_device', { device_token: newPhone(), target_user_id: ana.id }),
        client.rpc('forget_push_device', { device_token: phone, target_user_id: ana.id }),
      ]);
      expect(refusals.map(({ error }) => error?.code)).toEqual(refusals.map(() => '42501'));
    }
    expect(await tokensOf(ana)).toEqual([phone]);
  });

  it('deletes the phones with the account, and takes none for one that is gone', async () => {
    const leaving = await makePerson();
    const phone = newPhone();
    await call(leaving, PUT, phone);
    await call(leaving, PUT, newPhone());
    const kept = newPhone();
    await call(ana, PUT, kept);

    expect((await admin.auth.admin.deleteUser(leaving.id)).error).toBeNull();
    expect(await phonesOf(leaving)).toEqual([]);
    expect(await tokensOf(ana)).toEqual([kept]);
    expect((await call(leaving, PUT, phone)).status).toBe(401);
    // The account can also go after the bearer token was checked.
    const { error } = await admin.rpc('register_push_device', {
      device_token: phone, target_user_id: leaving.id,
    });
    expect(error?.code).toBe('23503');
  });

  it.skipIf(!hasPsql)('leaves nothing behind when an account is deleted while its phone registers', async () => {
    const leaving = await makePerson();
    const phone = newPhone();
    const commit = await openTransaction(`delete from auth.users where id = '${leaving.id}'`);
    const registering = admin.rpc('register_push_device', {
      device_token: phone, target_user_id: leaving.id,
    }).then(({ error }) => error?.code);
    await waitingFor('register_push_device');
    await commit();

    expect(await registering).toBe('23503');
    expect(await phonesOf(leaving)).toEqual([]);
  });

  it('takes only a lowercase hexadecimal token of a possible length', async () => {
    for (const token of ['', 'ABCD', 'xyz', 'a'.repeat(513)]) {
      const { error } = await admin.from('push_devices').insert({ token, user_id: ana.id });
      expect(error?.code).toBe('23514');
    }
    expect((await admin.from('push_devices').insert({ token: 'a'.repeat(512), user_id: ana.id })).error)
      .toBeNull();
  });
});
