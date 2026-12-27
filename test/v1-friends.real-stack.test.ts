/**
 * MOV-637: three people create, join and leave a circle through the v1
 * routes, against a real database.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import * as circleRoute from '../src/app/api/v1/friends/route';
import * as inviteRoute from '../src/app/api/v1/friends/invite/route';
import * as joinRoute from '../src/app/api/v1/friends/join/route';
import * as meRoute from '../src/app/api/v1/friends/me/route';
import * as memberRoute from '../src/app/api/v1/friends/members/[memberId]/route';
import * as previewRoute from '../src/app/api/v1/friends/preview/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-637 real-stack tests require local Supabase.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type Person = { email: string; id: string; token: string };
type Handler = (request: Request) => Promise<Response>;

const people: Person[] = [];
let answers = '';

async function call(person: Person, handler: Handler, body?: unknown) {
  const response = await handler(new Request('https://moviecal.test/api/v1/friends', {
    body: JSON.stringify(body), headers: { authorization: `Bearer ${person.token}` }, method: 'POST',
  }));
  const text = await response.text();
  answers += text;

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const show = async (person: Person) => (await call(person, circleRoute.GET)).body.circle;
const newToken = async (person: Person) =>
  new URL((await call(person, inviteRoute.POST)).body.inviteUrl).pathname.split('/').pop()!;
const join = (person: Person, token: string, memberName: string) =>
  call(person, joinRoute.POST, { memberName, token });
const remove = (person: Person, memberId: string) => call(person, (request) =>
  memberRoute.DELETE(request, { params: Promise.resolve({ memberId }) }));

describe('v1 friends routes — real database', () => {
  beforeAll(async () => {
    for (let index = 0; index < 3; index += 1) {
      const runId = randomUUID();
      const credentials = { email: `rs-mov637-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
      const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      expect(created.error).toBeNull();
      const person = { email: credentials.email, id: created.data.user!.id, token: '' };
      people.push(person);
      const signedIn = await createClient(url, anonKey, options).auth.signInWithPassword(credentials);
      expect(signedIn.error).toBeNull();
      person.token = signedIn.data.session!.access_token;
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
  }, 60_000);

  it('creates, joins, renames, removes and leaves', async () => {
    const [ana, ben, cat] = people;
    expect(await show(ana)).toBeNull();
    expect((await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Film club' })).status).toBe(201);
    expect((await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Second' })))
      .toMatchObject({ body: { code: 'already_in_circle' }, status: 409 });

    const token = await newToken(ana);
    expect((await call(ben, previewRoute.POST, { token })).body)
      .toEqual({ alreadyJoined: false, circle: { memberNames: ['Ana'], name: 'Film club' } });
    expect((await join(ben, token, 'Ben')).body.joined).toBe(true);
    expect((await join(ben, token, 'Ben')).body.joined).toBe(false);
    expect((await join(cat, token, 'Cat')).status).toBe(200);

    const circle = await show(ben);
    expect(circle).toMatchObject({
      isInCharge: false,
      members: [
        { isYou: false, name: 'Ana' }, { isYou: true, name: 'Ben' }, { isYou: false, name: 'Cat' },
      ],
      name: 'Film club',
    });
    const [, , catId] = circle.members.map(({ id }: { id: string }) => id);

    expect((await call(ben, circleRoute.PATCH, { name: 'Mine' })).status).toBe(403);
    expect((await call(ben, inviteRoute.POST)).status).toBe(403);
    expect((await remove(ben, catId)).status).toBe(403);
    expect((await call(ana, circleRoute.PATCH, { name: 'Matinee' })).body.circle.name).toBe('Matinee');
    expect((await call(ben, meRoute.PATCH, { name: 'Benny' })).body.circle.members[1].name).toBe('Benny');

    const removed = await remove(ana, catId);
    expect(removed.status).toBe(200);
    expect(await show(cat)).toBeNull();
    expect(await join(cat, token, 'Cat')).toMatchObject({ body: { code: 'invite_unavailable' }, status: 404 });
    const fresh = new URL(removed.body.invite.inviteUrl).pathname.split('/').pop()!;
    expect((await call(cat, previewRoute.POST, { token: fresh })).status).toBe(200);
    expect((await call(ana, inviteRoute.DELETE)).status).toBe(204);
    expect((await call(cat, previewRoute.POST, { token: fresh })).status).toBe(404);

    expect((await call(ana, meRoute.DELETE)).status).toBe(204);
    expect((await call(ana, meRoute.DELETE)).status).toBe(204);
    expect(await show(ben)).toMatchObject({ isInCharge: true, members: [{ name: 'Benny' }] });
  }, 60_000);
});
