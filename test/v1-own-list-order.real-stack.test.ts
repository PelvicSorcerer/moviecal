/**
 * MOV-729: people's own orders of a shared list and everyone's order through the
 * endpoints, against a real database. The database's own rules are tested in
 * own-list-order.real-stack.test.ts.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PUT as webPlace } from '../src/app/api/watchlist/[id]/own-place/route';
import { DELETE as unplace, PUT as place } from '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/own-place/route';
import { DELETE as clear, POST as placeLast } from '../src/app/api/v1/watchlists/[watchlistId]/own-order/route';
import { GET as read } from '../src/app/api/v1/watchlists/[watchlistId]/route';
import type { Database } from '../src/lib/supabase/database';
import { sortByEveryonesOrder, sortByOwnOrder, type AuthorizedWatchlistDetailPage } from '../src/lib/watchlist';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const roles = ['owner', 'member', 'third', 'outsider'] as const;
type Role = typeof roles[number];
const people = new Map<Role, { accessToken: string; id: string; refreshToken: string }>();
const movieIds: number[] = [];
let sharedId = '';
let personalId = '';
/** Oldest added first. */
let [a, b, c] = ['', '', ''];
let personalItem = '';
const reachable = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

const request = (method: string, role: Role, body?: unknown) =>
  new Request('https://moviecal.test/api/v1/watchlists/x', {
    body: JSON.stringify(body),
    headers: { authorization: `Bearer ${people.get(role)!.accessToken}` },
    method,
  });
const listContext = (watchlistId = sharedId) => ({ params: Promise.resolve({ watchlistId }) });
const itemContext = (itemId: string, watchlistId = sharedId) => ({ params: Promise.resolve({ itemId, watchlistId }) });

async function readList(role: Role, watchlistId = sharedId): Promise<AuthorizedWatchlistDetailPage> {
  const response = await read(request('GET', role), listContext(watchlistId));
  expect(response.status).toBe(200);

  return response.json();
}

const ownOrder = async (role: Role) => sortByOwnOrder((await readList(role)).items)
  .filter((item) => item.ownPlace).map((item) => item.id);

async function addMovie(watchlist_id: string, day: number) {
  const movie = await admin.from('movies')
    .insert({ title: 'MOV-729 probe', tmdb_id: randomInt(1_900_000_000, 2_000_000_000) }).select('id').single();
  expect(movie.error).toBeNull();
  movieIds.push(movie.data!.id);
  const item = await admin.from('watchlist_items')
    .insert({ added_at: `2026-12-0${day}T00:00:00Z`, movie_id: movie.data!.id, watchlist_id })
    .select('id').single();
  expect(item.error).toBeNull();

  return item.data!.id;
}

// CI must actually exercise these probes. Local runs may skip without a stack.
describe.skipIf(!reachable && !process.env.CI)('MOV-729 own order endpoints', () => {
  beforeAll(async () => {
    expect(reachable, 'real-stack requires a reachable disposable Supabase').toBe(true);
    const runId = randomUUID();

    for (const role of roles) {
      const credentials = { email: `mov729-${role}-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
      const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      expect(created.error).toBeNull();
      const signed = await createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options)
        .auth.signInWithPassword(credentials);
      expect(signed.error).toBeNull();
      const { access_token: accessToken, refresh_token: refreshToken } = signed.data.session!;
      people.set(role, { accessToken, id: created.data.user!.id, refreshToken });
    }

    const owner_user_id = people.get('owner')!.id;
    const list = await admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-729 probe', owner_user_id }).select('id').single();
    expect(list.error).toBeNull();
    sharedId = list.data!.id;
    expect((await admin.from('watchlist_memberships').insert((['member', 'third'] as const).map((role) => ({
      accepted_at: new Date().toISOString(), role: 'editor' as const, user_id: people.get(role)!.id, watchlist_id: sharedId,
    })))).error).toBeNull();
    [a, b, c] = [await addMovie(sharedId, 1), await addMovie(sharedId, 2), await addMovie(sharedId, 3)];

    const personal = await admin.from('watchlists')
      .upsert({ kind: 'personal', name: 'My watchlist', owner_user_id }, { ignoreDuplicates: true }).select('id');
    personalId = personal.data?.[0]?.id ?? (await admin.from('watchlists')
      .select('id').eq('owner_user_id', owner_user_id).eq('kind', 'personal').single()).data!.id;
    personalItem = await addMovie(personalId, 1);
  });

  afterAll(async () => {
    await Promise.all([...people.values()].map(({ id }) => admin.auth.admin.deleteUser(id)));
    if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
  });

  it('keeps each person’s order to themselves, and shows all of them the same everyone’s order', async () => {
    // The owner in the app: c, a. One order isn't enough for everyone's.
    expect((await place(request('PUT', 'owner', { afterItemId: null, roughly: true }), itemContext(c))).status).toBe(204);
    expect((await place(request('PUT', 'owner', { afterItemId: c }), itemContext(a))).status).toBe(204);
    const alone = await readList('member');
    expect(alone).toMatchObject({ everyonesOrder: null, ownOrder: { arranged: false, canChange: true } });
    expect(alone.items.every((item) => item.ownPlace === null && item.everyonesPlace === null)).toBe(true);

    // The member's first placement, on the website, makes everyone's order appear.
    const { accessToken, refreshToken } = people.get('member')!;
    expect((await webPlace(new NextRequest(`https://moviecal.test/api/watchlist/${a}/own-place?watchlist_id=${sharedId}`, {
      body: JSON.stringify({ afterItemId: null }),
      headers: { cookie: `moviecal-access-token=${accessToken}; moviecal-refresh-token=${refreshToken}` },
      method: 'PUT',
    }), { params: Promise.resolve({ id: a }) })).status).toBe(204);

    expect(await ownOrder('owner')).toEqual([c, a]);
    expect(await ownOrder('member')).toEqual([a]);
    expect(await ownOrder('third')).toEqual([]);

    // a and c both average 1.5, with 2 as their worst place, so the oldest on the list is first.
    for (const role of ['owner', 'member', 'third'] as const) {
      const list = await readList(role);
      expect(list.everyonesOrder).toEqual({ orderCount: 2, peopleCount: 3 });
      expect(sortByEveryonesOrder(list.items).map((item) => [item.id, item.everyonesPlace]))
        .toEqual([[a, 1], [c, 2], [b, null]]);
      expect(list.listOrder.arranged).toBe(false);
      expect(list.items.every((item) => item.listPlace === null)).toBe(true);
    }

    // Beside the movies there is nothing but the caller's own places and the two counts.
    const seen = JSON.stringify(await readList('third'));
    expect(seen).not.toContain('placedAt');
    expect(seen).not.toContain(people.get('member')!.id);
  });

  it('places several, puts one back and clears, for that person alone', async () => {
    const several = await placeLast(request('POST', 'member', { itemIds: [c, randomUUID(), c, a, b] }), listContext());
    expect(await several.json()).toEqual({ placedCount: 2 });
    expect(await ownOrder('member')).toEqual([a, c, b]);

    expect((await unplace(request('DELETE', 'member'), itemContext(c))).status).toBe(204);
    expect(await ownOrder('member')).toEqual([a, b]);

    for (let turn = 0; turn < 2; turn += 1) {
      expect((await clear(request('DELETE', 'member'), listContext())).status).toBe(204);
    }
    expect(await ownOrder('member')).toEqual([]);
    expect(await ownOrder('owner')).toEqual([c, a]);
    expect((await readList('owner')).everyonesOrder).toBeNull();
  });

  it('refuses an outsider, a list that isn’t shared, and a movie that is gone or not placed', async () => {
    const top = { afterItemId: null };
    const refusals = await Promise.all([
      place(request('PUT', 'outsider', top), itemContext(b)),
      clear(request('DELETE', 'outsider'), listContext()),
      place(request('PUT', 'owner', top), itemContext(personalItem, personalId)),
      place(request('PUT', 'owner', top), itemContext(randomUUID())),
      place(request('PUT', 'owner', { afterItemId: b }), itemContext(a)),
    ]);

    expect(refusals.map((response) => response.status)).toEqual([404, 404, 403, 404, 409]);
    expect(await ownOrder('owner')).toEqual([c, a]);
    expect(await readList('owner', personalId)).toMatchObject({
      everyonesOrder: null,
      items: [{ everyonesPlace: null, ownPlace: null }],
      ownOrder: { arranged: false, canChange: false },
    });
  });
});
