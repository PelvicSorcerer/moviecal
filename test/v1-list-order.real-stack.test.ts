/**
 * MOV-707, MOV-734: a list's order through the endpoints, against a real database. One member
 * moves a movie and the other reads it. The database's own rules are tested in
 * custom-list-order.real-stack.test.ts.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PATCH as webChoose } from '../src/app/api/watchlist/order/route';
import { PUT as webPlace } from '../src/app/api/watchlist/[id]/place/route';
import { DELETE as unplace, PUT as place } from '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/place/route';
import { DELETE as clear, PATCH as choose, POST as placeLast } from '../src/app/api/v1/watchlists/[watchlistId]/order/route';
import { PUT as placeOwn } from '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/own-place/route';
import { GET as read } from '../src/app/api/v1/watchlists/[watchlistId]/route';
import type { Database } from '../src/lib/supabase/database';
import { createListOrderAggregate } from '../src/lib/supabase/watchlist/list-order';
import { sortByListOrder, type AuthorizedWatchlistDetailPage } from '../src/lib/watchlist';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const roles = ['owner', 'member', 'outsider'] as const;
type Role = typeof roles[number];
const people = new Map<Role, { accessToken: string; id: string; refreshToken: string }>();
const movieIds: number[] = [];
let listId = '';
/** Oldest added first. */
let [a, b, c] = ['', '', ''];
const reachable = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

const request = (method: string, role: Role, body?: unknown) =>
  new Request('https://moviecal.test/api/v1/watchlists/x', {
    body: JSON.stringify(body),
    headers: { authorization: `Bearer ${people.get(role)!.accessToken}` },
    method,
  });
const listContext = () => ({ params: Promise.resolve({ watchlistId: listId }) });
const itemContext = (itemId: string) => ({ params: Promise.resolve({ itemId, watchlistId: listId }) });

async function readList(role: Role): Promise<AuthorizedWatchlistDetailPage> {
  const response = await read(request('GET', role), listContext());
  expect(response.status).toBe(200);

  return response.json();
}

/** The movies someone placed, in order, and the rest behind them. */
async function readOrder(role: Role) {
  const items = sortByListOrder((await readList(role)).items);

  return {
    placed: items.filter((item) => item.listPlace).map((item) => item.id),
    rest: items.filter((item) => !item.listPlace).map((item) => item.id),
  };
}

/** Whether the import page tells this person that the list has an order. */
const isArranged = (role: Role) => createListOrderAggregate({
  userClient: createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    ...options, global: { headers: { authorization: `Bearer ${people.get(role)!.accessToken}` } },
  }),
}).isListArranged(listId);

// CI must actually exercise these probes. Local runs may skip without a stack.
describe.skipIf(!reachable && !process.env.CI)('MOV-707 list order endpoints', () => {
  beforeAll(async () => {
    expect(reachable, 'real-stack requires a reachable disposable Supabase').toBe(true);
    const runId = randomUUID();

    for (const role of roles) {
      const credentials = { email: `mov707-${role}-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
      const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      expect(created.error).toBeNull();
      const signed = await createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options)
        .auth.signInWithPassword(credentials);
      expect(signed.error).toBeNull();
      const { access_token: accessToken, refresh_token: refreshToken } = signed.data.session!;
      people.set(role, { accessToken, id: created.data.user!.id, refreshToken });
    }

    const list = await admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-707 probe', owner_user_id: people.get('owner')!.id })
      .select('id').single();
    expect(list.error).toBeNull();
    listId = list.data!.id;
    expect((await admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(), role: 'editor', user_id: people.get('member')!.id, watchlist_id: listId,
    })).error).toBeNull();

    const itemIds: string[] = [];
    for (const day of [1, 2, 3]) {
      const movie = await admin.from('movies')
        .insert({ title: 'MOV-707 probe', tmdb_id: randomInt(1_800_000_000, 1_900_000_000) }).select('id').single();
      expect(movie.error).toBeNull();
      movieIds.push(movie.data!.id);
      const item = await admin.from('watchlist_items')
        .insert({ added_at: `2026-12-0${day}T00:00:00Z`, movie_id: movie.data!.id, watchlist_id: listId })
        .select('id').single();
      expect(item.error).toBeNull();
      itemIds.push(item.data!.id);
    }
    [a, b, c] = itemIds;
  });

  afterAll(async () => {
    await Promise.all([...people.values()].map(({ id }) => admin.auth.admin.deleteUser(id)));
    if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
  });

  it('shows one member the order another made, on both surfaces', async () => {
    const before = await readList('member');
    expect(before.listOrder).toEqual({ arranged: false, canChange: true, onlyOwnerCanChange: false });
    expect(before.items.map(({ id, listPlace }) => [id, listPlace])).toEqual([[c, null], [b, null], [a, null]]);

    expect(await isArranged('member')).toBe(false);

    // The app, then the website, as different people.
    expect((await place(request('PUT', 'owner', { afterItemId: null, roughly: true }), itemContext(c))).status).toBe(204);
    const { accessToken, refreshToken } = people.get('member')!;
    const moved = await webPlace(new NextRequest(`https://moviecal.test/api/watchlist/${a}/place?watchlist_id=${listId}`, {
      body: JSON.stringify({ afterItemId: c }),
      headers: { cookie: `moviecal-access-token=${accessToken}; moviecal-refresh-token=${refreshToken}` },
      method: 'PUT',
    }), { params: Promise.resolve({ id: a }) });
    expect(moved.status).toBe(204);

    for (const role of ['owner', 'member'] as const) {
      expect(await readOrder(role)).toEqual({ placed: [c, a], rest: [b] });
    }

    expect(await Promise.all(roles.map(isArranged))).toEqual([true, true, false]);

    const after = await readList('owner');
    expect(after.listOrder).toEqual({ arranged: true, canChange: true, onlyOwnerCanChange: false });
    expect(after.items.map((item) => item.id)).toEqual([c, b, a]);
    expect(after.items[0].listPlace).toEqual({
      placedAt: expect.stringMatching(/Z$/), position: expect.any(Number), roughly: true,
    });
  });

  it('refuses an outsider, a movie that isn’t there and one that has no place', async () => {
    const before = await readOrder('owner');
    const refusals = await Promise.all([
      place(request('PUT', 'outsider', { afterItemId: null }), itemContext(b)),
      clear(request('DELETE', 'outsider'), listContext()),
      place(request('PUT', 'owner', { afterItemId: null }), itemContext(randomUUID())),
      place(request('PUT', 'owner', { afterItemId: b }), itemContext(a)),
    ]);

    expect(refusals.map((response) => response.status)).toEqual([404, 404, 404, 409]);
    expect(await readOrder('owner')).toEqual(before);
  });

  it('places the rest from a careless list of ids, puts one back and clears', async () => {
    const several = await placeLast(request('POST', 'member', { itemIds: [b, randomUUID(), b, c] }), listContext());
    expect(await several.json()).toEqual({ placedCount: 1 });
    expect(await readOrder('owner')).toEqual({ placed: [c, a, b], rest: [] });

    expect((await unplace(request('DELETE', 'owner'), itemContext(c))).status).toBe(204);
    expect(await readOrder('member')).toEqual({ placed: [a, b], rest: [c] });

    for (const role of ['member', 'owner'] as const) {
      expect((await clear(request('DELETE', role), listContext())).status).toBe(204);
    }
    expect(await readOrder('owner')).toEqual({ placed: [], rest: [a, b, c] });
  });

  it('lets the owner keep the order to themselves, and give it back', async () => {
    const { accessToken, refreshToken } = people.get('owner')!;
    const chooseOnWebsite = (onlyOwnerCanChange: boolean) => webChoose(
      new NextRequest(`https://moviecal.test/api/watchlist/order?watchlist_id=${listId}`, {
        body: JSON.stringify({ onlyOwnerCanChange }),
        headers: { cookie: `moviecal-access-token=${accessToken}; moviecal-refresh-token=${refreshToken}` },
        method: 'PATCH',
      }),
    );
    const chooseInApp = (role: Role, onlyOwnerCanChange: boolean, watchlistId = listId) =>
      choose(request('PATCH', role, { onlyOwnerCanChange }), { params: Promise.resolve({ watchlistId }) });

    expect((await placeLast(request('POST', 'owner', { itemIds: [b, a] }), listContext())).status).toBe(200);
    expect((await chooseInApp('member', true)).status).toBe(403);
    expect((await chooseInApp('outsider', true)).status).toBe(404);
    expect((await chooseInApp('owner', true)).status).toBe(204);
    expect((await readList('owner')).listOrder).toEqual({ arranged: true, canChange: true, onlyOwnerCanChange: true });
    expect((await readList('member')).listOrder).toEqual({ arranged: true, canChange: false, onlyOwnerCanChange: true });

    const refusals = await Promise.all([
      place(request('PUT', 'member', { afterItemId: null }), itemContext(a)),
      unplace(request('DELETE', 'member'), itemContext(a)),
      placeLast(request('POST', 'member', { itemIds: [c] }), listContext()),
      clear(request('DELETE', 'member'), listContext()),
    ]);
    for (const refusal of refusals) {
      expect(refusal.status).toBe(403);
      expect(await refusal.json()).toMatchObject({ code: 'only_owner_can_change' });
    }
    const outsider = await clear(request('DELETE', 'outsider'), listContext());
    expect(outsider.status).toBe(404);
    expect(await outsider.json()).toEqual({ error: 'Watchlist not found.' });
    expect((await placeOwn(request('PUT', 'member', { afterItemId: null }), itemContext(c))).status).toBe(204);
    expect((await readList('member')).ownOrder).toEqual({ arranged: true, canChange: true });
    expect(await readOrder('member')).toEqual({ placed: [b, a], rest: [c] });

    expect((await chooseOnWebsite(false)).status).toBe(204);
    expect((await place(request('PUT', 'member', { afterItemId: null }), itemContext(a))).status).toBe(204);
    expect(await readOrder('owner')).toEqual({ placed: [a, b], rest: [c] });

    const personal = await admin.from('watchlists')
      .select('id').eq('kind', 'personal').eq('owner_user_id', people.get('owner')!.id).maybeSingle();
    const personalId = personal.data?.id ?? (await admin.from('watchlists')
      .insert({ kind: 'personal', name: 'Mine', owner_user_id: people.get('owner')!.id }).select('id').single()).data!.id;
    const refused = await chooseInApp('owner', true, personalId);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'Only a shared list has this choice.' });
  });
});
