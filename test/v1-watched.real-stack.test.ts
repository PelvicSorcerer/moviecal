/**
 * MOV-583 — bearer watched marks against a real database: each member of a
 * shared list reads and changes only their own.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */

import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DELETE as unmark,
  PUT as mark,
} from '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/watched/route';
import { GET as read } from '../src/app/api/v1/watchlists/[watchlistId]/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const roles = ['owner', 'member', 'outsider'] as const;
type Role = typeof roles[number];
const actors = new Map<Role, { id: string; token: string }>();
const admin = createClient<Database>(url, serviceKey, options);
let listId = '';
let itemId = '';
let movieId = 0;
const reachable = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

function request(method: string, role: Role) {
  return new Request('https://moviecal.test/api/v1/watchlists/x', {
    headers: { authorization: `Bearer ${actors.get(role)!.token}` },
    method,
  });
}

function setWatched(handler: typeof mark, method: string, role: Role) {
  return handler(request(method, role), {
    params: Promise.resolve({ itemId, watchlistId: listId }),
  });
}

async function readWatchedAt(role: Role): Promise<string | null> {
  const response = await read(request('GET', role), {
    params: Promise.resolve({ watchlistId: listId }),
  });

  expect(response.status).toBe(200);

  return (await response.json()).items[0].watchedAt;
}

// CI must actually exercise these probes. Local runs may skip without a stack.
describe.skipIf(!reachable && !process.env.CI)('MOV-583 bearer watched marks', () => {
  beforeAll(async () => {
    expect(reachable, 'real-stack requires a reachable disposable Supabase').toBe(true);
    const runId = randomUUID();

    for (const role of roles) {
      const email = `mov583-${role}-${runId}@moviecal.test`;
      const password = `Moviecal-${runId}-Aa1!`;
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      expect(created.error).toBeNull();
      const id = created.data.user!.id;
      actors.set(role, { id, token: '' });
      const signed = await createClient<Database>(url, anonKey, options)
        .auth.signInWithPassword({ email, password });
      expect(signed.error).toBeNull();
      actors.set(role, { id, token: signed.data.session!.access_token });
    }

    const movie = await admin
      .from('movies')
      .insert({ title: 'MOV-583 probe', tmdb_id: randomInt(1_500_000_000, 2_000_000_000) })
      .select('id')
      .single();
    expect(movie.error).toBeNull();
    movieId = movie.data!.id;

    const list = await admin
      .from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-583 probe', owner_user_id: actors.get('owner')!.id })
      .select('id')
      .single();
    expect(list.error).toBeNull();
    listId = list.data!.id;

    const membership = await admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(),
      role: 'editor',
      user_id: actors.get('member')!.id,
      watchlist_id: listId,
    });
    expect(membership.error).toBeNull();

    const item = await admin
      .from('watchlist_items')
      .insert({ movie_id: movieId, watchlist_id: listId })
      .select('id')
      .single();
    expect(item.error).toBeNull();
    itemId = item.data!.id;
  });

  afterAll(async () => {
    await Promise.all(
      [...actors.values()].map(({ id }) => admin.auth.admin.deleteUser(id)),
    );
    if (movieId) await admin.from('movies').delete().eq('id', movieId);
  });

  it('keeps each member’s mark to themselves and refuses outsiders', async () => {
    const first = await (await setWatched(mark, 'PUT', 'owner')).json();
    const again = await (await setWatched(mark, 'PUT', 'owner')).json();

    expect(first).toEqual({ id: itemId, watchedAt: expect.stringMatching(/Z$/) });
    expect(again).toEqual(first);
    expect(await readWatchedAt('owner')).toBe(first.watchedAt);
    expect(await readWatchedAt('member')).toBeNull();

    expect((await setWatched(unmark, 'DELETE', 'member')).status).toBe(200);
    expect((await setWatched(mark, 'PUT', 'outsider')).status).toBe(404);
    expect(await readWatchedAt('owner')).toBe(first.watchedAt);

    expect((await setWatched(unmark, 'DELETE', 'owner')).status).toBe(200);
    expect(await readWatchedAt('owner')).toBeNull();
  });
});
