/**
 * MOV-533 — access rules of public.watched_movies against a real database.
 *
 * `owner` and `member` share a watchlist, which is the relationship most likely
 * to leak a mark. Everything here is disposable and removed in afterAll.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */

import { randomInt, randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const LABELS = ['owner', 'member'] as const;

type Label = typeof LABELS[number];
type Client = SupabaseClient<Database>;

async function isSupabaseReachable(url: string): Promise<boolean> {
  try {
    await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) });

    return true;
  } catch {
    return false;
  }
}

const canRun = Boolean(SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY)
  && await isSupabaseReachable(SUPABASE_URL);

describe.skipIf(!canRun)('watched_movies — real-stack (requires Supabase)', () => {
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const admin = createClient<Database>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, options);
  const anon = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, options);
  const userIds = {} as Record<Label, string>;
  const clients = {} as Record<Label, Client>;
  let movieId = 0;

  function mark(client: Client, userId: string) {
    return client.from('watched_movies').upsert(
      { movie_id: movieId, user_id: userId },
      { ignoreDuplicates: true, onConflict: 'user_id,movie_id' },
    );
  }

  async function storedMarks() {
    const { data, error } = await admin
      .from('watched_movies')
      .select('user_id, watched_at')
      .eq('movie_id', movieId);

    expect(error).toBeNull();

    return data ?? [];
  }

  beforeAll(async () => {
    for (const label of LABELS) {
      const runId = randomUUID().replace(/-/g, '').slice(0, 12);
      const email = `rs-mov533-${label}-${runId}@moviecal.test`;
      const password = `Moviecal-${runId}-Aa1!`;
      const created = await admin.auth.admin.createUser({ email, email_confirm: true, password });

      if (created.error) throw created.error;
      userIds[label] = created.data.user.id;

      const client = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, options);
      const signedIn = await client.auth.signInWithPassword({ email, password });

      if (signedIn.error) throw signedIn.error;
      clients[label] = client;
    }

    const movie = await admin
      .from('movies')
      .insert({ title: 'MOV-533 probe', tmdb_id: randomInt(1_500_000_000, 2_000_000_000) })
      .select('id')
      .single();

    if (movie.error) throw movie.error;
    movieId = movie.data.id;

    const list = await admin
      .from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-533 probe', owner_user_id: userIds.owner })
      .select('id')
      .single();

    if (list.error) throw list.error;

    const membership = await admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(),
      role: 'editor',
      user_id: userIds.member,
      watchlist_id: list.data.id,
    });
    const item = await admin
      .from('watchlist_items')
      .insert({ movie_id: movieId, watchlist_id: list.data.id });

    if (membership.error) throw membership.error;
    if (item.error) throw item.error;
  });

  beforeEach(async () => {
    await admin.from('watched_movies').delete().eq('movie_id', movieId);
  });

  afterAll(async () => {
    await Promise.all(
      Object.values(userIds).map((id) => admin.auth.admin.deleteUser(id)),
    );
    if (movieId) await admin.from('movies').delete().eq('id', movieId);
  });

  it('lets a person mark, re-mark, read and clear their own movie', async () => {
    expect((await mark(clients.owner, userIds.owner)).error).toBeNull();
    const [first] = await storedMarks();

    expect((await mark(clients.owner, userIds.owner)).error).toBeNull();
    expect(await storedMarks()).toEqual([first]);

    const own = await clients.owner.from('watched_movies').select('movie_id');
    expect(own.data).toEqual([{ movie_id: movieId }]);

    const cleared = await clients.owner.from('watched_movies').delete().eq('movie_id', movieId);
    expect(cleared.error).toBeNull();
    expect(await storedMarks()).toEqual([]);
  });

  it('hides a mark from another member of the same shared list', async () => {
    await mark(clients.owner, userIds.owner);

    const seen = await clients.member.from('watched_movies').select('movie_id');
    expect(seen.error).toBeNull();
    expect(seen.data).toEqual([]);

    await clients.member.from('watched_movies').delete().eq('user_id', userIds.owner);
    expect(await storedMarks()).toHaveLength(1);
  });

  it('refuses a mark made in someone else’s name', async () => {
    expect((await mark(clients.member, userIds.owner)).error).not.toBeNull();
    expect(await storedMarks()).toEqual([]);
  });

  it('refuses updates, and refuses signed-out callers entirely', async () => {
    await mark(clients.owner, userIds.owner);

    const update = await clients.owner
      .from('watched_movies')
      .update({ watched_at: '2020-01-01T00:00:00Z' })
      .eq('movie_id', movieId);

    expect(update.error).not.toBeNull();
    expect((await anon.from('watched_movies').select('movie_id')).error).not.toBeNull();
    expect((await mark(anon, userIds.owner)).error).not.toBeNull();
  });
});
