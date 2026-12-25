import { randomInt, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET as saved } from '../src/app/api/v1/movies/saved/route';
import { GET as summaries } from '../src/app/api/v1/watchlists/summaries/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const roles = ['owner', 'editor', 'pending', 'outsider'] as const;
type Role = typeof roles[number];
const actors = new Map<Role, { id: string; token: string }>();
const admin = createClient<Database>(url, serviceKey, options);
const tmdbId = randomInt(1_000_000_000, 2_000_000_000);
let listId = '';
let itemId = '';
let movieId = 0;
const reachable = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

// CI must actually exercise these probes. Local runs may skip without a stack.
describe.skipIf(!reachable && !process.env.CI)('MOV-584 list counts and saved movies access', () => {
  beforeAll(async () => {
    expect(reachable, 'real-stack requires a reachable disposable Supabase').toBe(true);
    const runId = randomUUID();
    for (const role of roles) {
      const email = `mov584-${role}-${runId}@moviecal.test`;
      const password = `Moviecal-${runId}-Aa1!`;
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      expect(created.error).toBeNull();
      const id = created.data.user!.id;
      actors.set(role, { id, token: '' }); // cleanup also covers partial setup failures
      const signed = await createClient<Database>(url, anonKey, options)
        .auth.signInWithPassword({ email, password });
      expect(signed.error).toBeNull();
      actors.set(role, { id, token: signed.data.session!.access_token });
    }
    const owner = actors.get('owner')!;
    const list = await admin.from('watchlists').insert({
      owner_user_id: owner.id, kind: 'shared', name: `MOV-584 ${runId}`,
    }).select('id').single();
    expect(list.error).toBeNull();
    listId = list.data!.id;
    for (const role of ['editor', 'pending'] as const) {
      const inserted = await admin.from('watchlist_memberships').insert({
        watchlist_id: listId, user_id: actors.get(role)!.id, role: 'editor',
        accepted_at: role === 'editor' ? new Date().toISOString() : null,
      });
      expect(inserted.error).toBeNull();
    }
    const movie = await admin.from('movies').insert({
      tmdb_id: tmdbId, title: `MOV-584 ${runId}`, release_date: '2099-01-01',
    }).select('id').single();
    expect(movie.error).toBeNull();
    movieId = movie.data!.id;
    const item = await admin.from('watchlist_items').insert({
      user_id: owner.id, watchlist_id: listId, movie_id: movieId,
    }).select('id').single();
    expect(item.error).toBeNull();
    itemId = item.data!.id;
    const mark = await admin.from('watched_movies').insert({ user_id: owner.id, movie_id: movieId });
    expect(mark.error).toBeNull();
  }, 30000);

  afterAll(async () => {
    if (listId) expect((await admin.from('watchlists').delete().eq('id', listId)).error).toBeNull();
    if (movieId) expect((await admin.from('movies').delete().eq('id', movieId)).error).toBeNull();
    for (const actor of actors.values()) {
      expect((await admin.auth.admin.deleteUser(actor.id)).error).toBeNull();
    }
  });

  function request(path: string, token: string) {
    return new Request(`https://moviecal.test/api/v1${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  }

  it.each(roles)('shows the shared list only to people who can open it: %s', async (role) => {
    const { token } = actors.get(role)!;
    const counted = await summaries(request('/watchlists/summaries', token));
    const held = await saved(request('/movies/saved', token));
    expect([counted.status, held.status]).toEqual([200, 200]);
    const counts = (await counted.json()).summaries;
    const { savedMovies } = await held.json();

    if (role === 'owner' || role === 'editor') {
      // Only the owner has watched it; their mark never changes the editor's count.
      expect(counts[listId]).toMatchObject({
        movieCount: 1, toWatchCount: role === 'owner' ? 0 : 1,
      });
      expect(savedMovies[tmdbId]).toEqual({ [listId]: itemId });
    } else {
      expect(counts[listId]).toBeUndefined();
      expect(savedMovies).toEqual({});
    }
  });
});
