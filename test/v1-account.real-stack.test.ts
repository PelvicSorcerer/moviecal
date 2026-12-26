/**
 * MOV-610: deleting an account on a disposable database. What happens to an owned
 * list that has other members is decided by the database and tested with that rule.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GET as calendarFeed } from '../src/app/api/calendar/[token]/route';
import { DELETE, GET } from '../src/app/api/v1/account/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const reachable = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

type Person = { id: string; email: string; bearer: string };

// CI must actually exercise these probes. Local runs may skip without a stack.
describe.skipIf(!reachable && !process.env.CI)('MOV-610 account deletion', () => {
  const admin = createClient<Database>(url, serviceKey, options);
  const runId = randomUUID();
  const people: Person[] = [];
  let departing: Person;
  let keeper: Person;
  let bystander: Person;
  let movieId = 0;
  let personalId = '';
  let ownListId = '';
  let keeperListId = '';
  let keeperPersonalId = '';
  const calendarTokens = { departing: `mov610-d-${runId}`, keeper: `mov610-k-${runId}` };

  async function makePerson(label: string): Promise<Person> {
    const credentials = {
      email: `mov610-${label}-${runId}@moviecal.test`,
      password: `Moviecal-${runId}-Aa1!`,
    };
    const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
    expect(created.error).toBeNull();
    const person = { id: created.data.user!.id, email: credentials.email, bearer: '' };
    people.push(person); // cleanup covers partial setup
    const signedIn = await createClient<Database>(url, anonKey, options)
      .auth.signInWithPassword(credentials);
    expect(signedIn.error).toBeNull();
    person.bearer = signedIn.data.session!.access_token;
    return person;
  }

  async function insertId(
    table: 'watchlists' | 'watchlist_items' | 'watchlist_memberships' | 'watchlist_invite_links',
    row: Record<string, unknown>,
  ): Promise<string> {
    const { data, error } = await admin.from(table).insert(row as never).select('id').single();
    expect(error).toBeNull();
    return (data as unknown as { id: string }).id;
  }

  async function personalListOf(person: Person): Promise<string> {
    const { data, error } = await admin.rpc('ensure_personal_watchlist_for_user', {
      target_user_id: person.id,
    });
    expect(error).toBeNull();
    return data as string;
  }

  /** How many rows a table has for a column's value. */
  async function count(table: keyof Database['public']['Tables'], column: string, value: string) {
    const { count: rows, error } = await admin.from(table)
      .select('*', { count: 'exact', head: true })
      .eq(column as never, value as never);
    expect(error).toBeNull();
    return rows;
  }

  const request = (method: string, person: Person) =>
    new Request('https://moviecal.test/api/v1/account', {
      method,
      headers: { authorization: `Bearer ${person.bearer}` },
    });

  const feedStatus = async (token: string) => (await calendarFeed(
    new Request(`https://moviecal.test/api/calendar/${token}`),
    { params: Promise.resolve({ token }) },
  )).status;

  beforeAll(async () => {
    expect(reachable, 'real-stack requires a reachable disposable Supabase').toBe(true);
    departing = await makePerson('departing');
    keeper = await makePerson('keeper');
    bystander = await makePerson('bystander');
    const invitee = await makePerson('invitee');

    const movie = await admin.from('movies').insert({
      tmdb_id: randomInt(1_000_000_000, 2_000_000_000),
      title: `MOV-610 ${runId}`,
      release_date: '2099-01-01',
    }).select('id').single();
    expect(movie.error).toBeNull();
    movieId = movie.data!.id;

    personalId = await personalListOf(departing);
    keeperPersonalId = await personalListOf(keeper);
    ownListId = await insertId('watchlists', {
      owner_user_id: departing.id, kind: 'shared', name: 'Nobody else here',
    });
    keeperListId = await insertId('watchlists', {
      owner_user_id: keeper.id, kind: 'shared', name: 'Kept',
    });

    // The bystander joined first, although their row was added after the departing person's.
    for (const [person, acceptedAt] of [
      [departing, '2026-02-01T00:00:00Z'],
      [bystander, '2026-01-01T00:00:00Z'],
      [invitee, null],
    ] as const) {
      await insertId('watchlist_memberships', {
        watchlist_id: keeperListId, user_id: person.id, role: 'editor',
        invited_by_user_id: person === bystander ? departing.id : keeper.id,
        accepted_at: acceptedAt,
      });
    }

    for (const watchlist_id of [personalId, ownListId, keeperPersonalId]) {
      await insertId('watchlist_items', { watchlist_id, movie_id: movieId });
    }

    // Added by the departing person, as themselves, to someone else's list.
    const added = await createClient<Database>(url, anonKey, {
      ...options, global: { headers: { Authorization: `Bearer ${departing.bearer}` } },
    }).from('watchlist_items').insert({
      user_id: departing.id, watchlist_id: keeperListId, movie_id: movieId,
    });
    expect(added.error).toBeNull();

    for (const [person, watchlist_id] of [[departing, ownListId], [keeper, keeperListId]] as const) {
      await insertId('watchlist_invite_links', {
        watchlist_id, created_by_user_id: person.id, token_hash: `mov610-${person.id}`,
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      });
      expect((await admin.from('watched_movies')
        .insert({ user_id: person.id, movie_id: movieId })).error).toBeNull();
    }

    for (const [person, token] of [
      [departing, calendarTokens.departing], [keeper, calendarTokens.keeper],
    ] as const) {
      expect((await admin.from('calendar_tokens')
        .insert({ user_id: person.id, token })).error).toBeNull();
    }
  }, 30_000);

  afterAll(async () => {
    for (const { id } of people) {
      await admin.auth.admin.deleteUser(id);
    }
    if (movieId) await admin.from('movies').delete().eq('id', movieId);
  });

  it('shows each person only their own lists, and the member who joined first', async () => {
    const [mine, theirs] = await Promise.all([
      GET(request('GET', departing)), GET(request('GET', keeper)),
    ]);

    expect([mine.status, theirs.status]).toEqual([200, 200]);
    expect(await mine.json()).toEqual({
      email: departing.email,
      usesApple: false,
      ownedSharedLists: [{
        id: ownListId, name: 'Nobody else here', otherMemberCount: 0, nextOwnerEmail: null,
      }],
    });
    expect((await theirs.json()).ownedSharedLists).toEqual([{
      id: keeperListId, name: 'Kept', otherMemberCount: 2, nextOwnerEmail: bystander.email,
    }]);
  });

  it("removes everything of the caller's and nothing of anyone else's", async () => {
    expect(await feedStatus(calendarTokens.departing)).toBe(200);

    const response = await DELETE(request('DELETE', departing));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ appleAccess: 'none' });

    // Gone: the account and every table that held something of theirs.
    expect((await admin.auth.admin.getUserById(departing.id)).data.user).toBeNull();
    expect(await Promise.all([
      count('watchlists', 'owner_user_id', departing.id),
      count('watchlist_items', 'watchlist_id', personalId),
      count('watchlist_items', 'watchlist_id', ownListId),
      count('watchlist_memberships', 'user_id', departing.id),
      count('watchlist_memberships', 'invited_by_user_id', departing.id),
      count('watchlist_invite_links', 'created_by_user_id', departing.id),
      count('watched_movies', 'user_id', departing.id),
      count('calendar_tokens', 'user_id', departing.id),
    ])).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    // Kept: the other lists, the movie the person added, and everyone else on them.
    expect(await Promise.all([
      count('watchlists', 'owner_user_id', keeper.id),
      count('watchlist_items', 'watchlist_id', keeperPersonalId),
      count('watchlist_items', 'watchlist_id', keeperListId),
      count('watchlist_memberships', 'watchlist_id', keeperListId),
      count('watchlist_invite_links', 'watchlist_id', keeperListId),
      count('watched_movies', 'user_id', keeper.id),
      count('movies', 'id', String(movieId)),
    ])).toEqual([2, 1, 1, 3, 1, 1, 1]);
    expect((await GET(request('GET', keeper))).status).toBe(200);
    expect(await feedStatus(calendarTokens.keeper)).toBe(200);
  });

  it('ends the old sign-in and calendar link', async () => {
    expect((await GET(request('GET', departing))).status).toBe(401);
    expect((await DELETE(request('DELETE', departing))).status).toBe(401);
    expect(await feedStatus(calendarTokens.departing)).toBe(404);
  });
});
