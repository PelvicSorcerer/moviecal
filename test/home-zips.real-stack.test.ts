/**
 * MOV-762: who can read and change a home ZIP code, and the data about what plays
 * near one, straight at the database. MOV-763: the same ZIP code through the routes
 * of the app and the website.
 *
 * `ana` and `ben` share a list and a friends circle, which is where a home ZIP
 * would be most likely to leak.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { createHash, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import * as webRoute from '../src/app/api/home-zip/route';
import * as appRoute from '../src/app/api/v1/home-zip/route';
import { findRegionsNear } from '../src/lib/showtimes/nearby-theaters';
import { findZipCoordinates } from '../src/lib/showtimes/zip-codes';
import {
  loadTheaterFacts,
  readStoredAreas,
  saveAreaCheck,
  saveRegionList,
} from '../src/lib/supabase/area-checks';
import { listHomeZips } from '../src/lib/supabase/home-zips';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-762 real-stack tests require local Supabase.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const connect = () => createClient<Database>(url, anonKey, options);
type Client = ReturnType<typeof connect>;
type Person = { client: Client; id: string };

const people: Person[] = [];

async function makePerson(): Promise<Person> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov762-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const person = { client: connect(), id: created.data.user!.id };
  people.push(person); // cleanup covers partial setup
  expect((await person.client.auth.signInWithPassword(credentials)).error).toBeNull();
  return person;
}

const save = (person: Person, zip: string) =>
  person.client.from('home_zips').upsert({ user_id: person.id, zip });

async function storedZips(...ids: string[]) {
  const { data, error } = await admin.from('home_zips').select('user_id, zip').in('user_id', ids);
  expect(error).toBeNull();
  return data!;
}

describe('home ZIP codes and checks near them — real database', () => {
  let ana: Person;
  let ben: Person;
  let listId = '';
  let circleId = '';

  beforeAll(async () => {
    [ana, ben] = [await makePerson(), await makePerson()];

    const list = await admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-762 probe', owner_user_id: ana.id }).select('id').single();
    expect(list.error).toBeNull();
    listId = list.data!.id;
    expect((await admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(), role: 'editor', user_id: ben.id, watchlist_id: listId,
    })).error).toBeNull();

    const circle = await ana.client.rpc('create_friend_circle', { circle_name: 'MOV-762 probe', member_name: 'Ana' });
    expect(circle.error).toBeNull();
    circleId = circle.data!;
    const hash = createHash('sha256').update(randomUUID()).digest('hex');
    expect((await ana.client.rpc('rotate_friend_circle_invite_link', { new_token_hash: hash })).error).toBeNull();
    const joined = await ben.client.rpc('join_friend_circle', { invite_token_hash: hash, member_name: 'Ben' });
    expect(joined.error).toBeNull();
    expect(joined.data).toHaveLength(1);
  }, 60_000);

  beforeEach(async () => {
    for (const person of [ana, ben]) {
      expect((await person.client.from('home_zips').delete().eq('user_id', person.id)).error).toBeNull();
    }
  });

  afterAll(async () => {
    if (circleId) await admin.from('friend_circles').delete().eq('id', circleId);
    if (listId) await admin.from('watchlists').delete().eq('id', listId);
    for (const { id } of people) await admin.auth.admin.deleteUser(id);
  }, 60_000);

  it('keeps one home ZIP for each person, who can read, change and remove it', async () => {
    expect((await save(ana, '72712')).error).toBeNull();
    expect((await save(ana, '01001')).error).toBeNull();
    expect((await ana.client.from('home_zips').select('zip')).data).toEqual([{ zip: '01001' }]);
    expect((await ana.client.from('home_zips').insert({ user_id: ana.id, zip: '38103' })).error?.code).toBe('23505');

    for (let round = 0; round < 2; round += 1) {
      expect((await ana.client.from('home_zips').delete().eq('user_id', ana.id)).error).toBeNull();
      expect(await storedZips(ana.id)).toEqual([]);
    }
  });

  it('refuses anything but five digits', async () => {
    await save(ana, '72712');
    for (const zip of ['', '7271', '727123', '72712-1234', ' 72712', '72712\n', '7271a', '７２７１２']) {
      expect((await save(ana, zip)).error?.code, JSON.stringify(zip)).toBe('23514');
    }
    expect((await save(ana, null as unknown as string)).error?.code).toBe('23502');
    expect(await storedZips(ana.id)).toEqual([{ user_id: ana.id, zip: '72712' }]);
  });

  it('is out of reach for someone on the same list and in the same circle', async () => {
    await save(ana, '72712');
    await save(ben, '38103');

    const zips = () => ben.client.from('home_zips');
    expect((await zips().select('user_id, zip')).data).toEqual([{ user_id: ben.id, zip: '38103' }]);
    expect((await zips().update({ zip: '10001' }).eq('user_id', ana.id).select()).data).toEqual([]);
    expect((await zips().delete().eq('user_id', ana.id).select()).data).toEqual([]);
    expect((await zips().upsert({ user_id: ana.id, zip: '10001' })).error?.code).toBe('42501');
    // Nor can they hand theirs over.
    expect((await zips().update({ user_id: ana.id }).eq('user_id', ben.id)).error?.code).toBe('42501');

    expect(await storedZips(ana.id, ben.id)).toEqual(expect.arrayContaining([
      { user_id: ana.id, zip: '72712' }, { user_id: ben.id, zip: '38103' },
    ]));

    // Nor save one for a person who has none.
    await ana.client.from('home_zips').delete().eq('user_id', ana.id);
    expect((await zips().insert({ user_id: ana.id, zip: '10001' })).error?.code).toBe('42501');
    expect(await storedZips(ana.id)).toEqual([]);
  });

  it('is out of reach for anonymous callers, and the server can only read it', async () => {
    await save(ana, '72712');

    const anon = connect();
    const refusals = await Promise.all([
      anon.from('home_zips').select('zip'),
      ...[anon, admin].flatMap((client) => [
        client.from('home_zips').insert({ user_id: ben.id, zip: '10001' }),
        client.from('home_zips').update({ zip: '10001' }).eq('user_id', ana.id),
        client.from('home_zips').delete().eq('user_id', ana.id),
      ]),
    ]);
    expect(refusals.map(({ error }) => error?.code)).toEqual(refusals.map(() => '42501'));
    expect(await storedZips(ana.id, ben.id)).toEqual([{ user_id: ana.id, zip: '72712' }]);
  });

  it('goes with the account, and only that one', async () => {
    const leaving = await makePerson();
    await save(leaving, '72712');
    await save(ana, '72712');

    expect((await admin.auth.admin.deleteUser(leaving.id)).error).toBeNull();
    expect(await storedZips(leaving.id, ana.id)).toEqual([{ user_id: ana.id, zip: '72712' }]);
    // Their token still works for a while.
    expect((await save(leaving, '72712')).error?.code).toBe('23503');
  });

  it('is the same one in the app and on the website, for its owner alone', async () => {
    const callers = await Promise.all([ana, ben].map(async ({ client }) => {
      const { access_token: access, refresh_token: refresh } = (await client.auth.getSession()).data.session!;
      const send = async (
        handler: (request: NextRequest) => Promise<Response>,
        method: string,
        headers: Record<string, string>,
        zip?: string,
      ) => {
        const response = await handler(new NextRequest('https://moviecal.test/api/home-zip', {
          body: zip && JSON.stringify({ zip }), headers, method,
        }));
        const text = await response.text();
        return { body: text ? JSON.parse(text) : null, status: response.status };
      };
      const side = (route: typeof appRoute | typeof webRoute, headers: Record<string, string>) => ({
        read: () => send(route.GET, 'GET', headers),
        remove: () => send(route.DELETE, 'DELETE', headers),
        save: (zip: string) => send(route.PUT, 'PUT', headers, zip),
      });
      return {
        app: side(appRoute, { authorization: `Bearer ${access}` }),
        web: side(webRoute, { cookie: `moviecal-access-token=${access}; moviecal-refresh-token=${refresh}` }),
      };
    }));
    const [own, other] = callers;
    const answers = (zip: string | null) => ({ body: { zip }, status: 200 });
    const removed = { body: null, status: 204 };

    expect(await own.web.read()).toEqual(answers(null));
    expect(await own.app.save('72712')).toEqual(answers('72712'));
    expect(await own.web.read()).toEqual(answers('72712'));
    expect(await own.web.save('38103')).toEqual(answers('38103'));
    expect(await own.app.read()).toEqual(answers('38103'));

    expect(await other.app.read()).toEqual(answers(null));
    expect(await other.web.remove()).toEqual(removed);
    expect(await storedZips(ana.id)).toEqual([{ user_id: ana.id, zip: '38103' }]);

    expect(await own.app.remove()).toEqual(removed);
    expect(await own.web.remove()).toEqual(removed);
    expect(await own.web.read()).toEqual(answers(null));
  });

  // No ZIP code starts with 000, so these can't be anyone's.
  const AREA = '000';
  const REGION = '00';
  const theater = { latitude: 36.33, longitude: -94.18, tmdb_ids: [603, 604], unmatched_titles: ['probe'] };
  const check = { area: AREA, checked_at: '2026-12-28T06:00:00+00:00', showings_on: '2026-12-29', theaters: [theater] };
  const region = {
    read_at: '2026-12-28T06:00:00+00:00',
    region: REGION,
    theaters: [{ latitude: 36.33, longitude: -94.18, zip: '72712' }],
  };

  describe('area checks and region theaters', () => {
    const storedCheck = async () => (await admin.from('area_checks').select().eq('area', AREA)).data;

    beforeEach(async () => {
      expect((await admin.from('area_checks').upsert(check)).error).toBeNull();
      expect((await admin.from('region_theaters').upsert(region)).error).toBeNull();
    });

    afterAll(async () => {
      await admin.from('area_checks').delete().eq('area', AREA);
      await admin.from('region_theaters').delete().eq('region', REGION);
    });

    it('are for the server alone', async () => {
      for (const client of [ana.client, connect()]) {
        const refusals = await Promise.all([
          client.from('area_checks').select('area'),
          client.from('area_checks').insert({ ...check, area: '001' }),
          client.from('area_checks').update({ theaters: [] }).eq('area', AREA),
          client.from('area_checks').delete().eq('area', AREA),
          client.from('region_theaters').select('region'),
          client.from('region_theaters').insert({ ...region, region: '01' }),
          client.from('region_theaters').update({ theaters: [] }).eq('region', REGION),
          client.from('region_theaters').delete().eq('region', REGION),
        ]);
        expect(refusals.map(({ error }) => error?.code)).toEqual(refusals.map(() => '42501'));
      }
      expect(await storedCheck()).toEqual([check]);
      expect((await admin.from('region_theaters').select().eq('region', REGION)).data).toEqual([region]);
    });

    it('come back by region, and home ZIPs without a name', async () => {
      const area = {
        area: AREA, checkedAt: '2026-12-31T06:00:00.000Z', showingsOn: '2027-01-02', theaters: null,
      };
      const list = { readAt: area.checkedAt, region: REGION, theaters: region.theaters };
      await saveAreaCheck(admin, area);
      await saveRegionList(admin, list);
      await save(ana, '72712');
      await save(ben, '72712');

      expect(await readStoredAreas(admin, [REGION, '99'])).toEqual({ areas: [area], regions: [list] });
      expect(await readStoredAreas(admin, ['99'])).toEqual({ areas: [], regions: [] });
      expect((await listHomeZips(admin)).filter((zip) => zip === '72712')).toEqual(['72712']);
    });

    it('tell each person what plays near their own home ZIP', async () => {
      const home = findZipCoordinates('72712')!;
      const regions = findRegionsNear(home);
      const now = new Date().toISOString();

      try {
        for (const name of regions) {
          // Only one is nearby. The others show that the source covers their region.
          const place = name === '72' ? home : { latitude: 45, longitude: -100 };
          await saveRegionList(admin, { readAt: now, region: name, theaters: [{ ...place, zip: `${name}712` }] });
        }
        await saveAreaCheck(admin, {
          area: '727', checkedAt: now, showingsOn: now.slice(0, 10), theaters: [{ ...theater, ...home }],
        });
        await save(ana, '72712');
        await save(ben, '38103');

        // A client each time, as for each request, because what is read is kept with it.
        const factsOf = async (person: Person) => {
          const { access_token: token } = (await person.client.auth.getSession()).data.session!;
          return loadTheaterFacts({
            adminClient: admin,
            userClient: createClient<Database>(url, anonKey, {
              ...options, global: { headers: { Authorization: `Bearer ${token}` } },
            }),
          });
        };
        const day = now.slice(0, 10);
        expect((await factsOf(ana)).nearby_theaters).toEqual({
          complete: { checkedOn: day, showingsOn: day },
          playing: new Map([[603, day], [604, day]]),
          unmatchedTitles: new Set(['probe']),
        });
        expect((await factsOf(ben)).nearby_theaters).toMatchObject({ complete: null, playing: new Map() });

        await ana.client.from('home_zips').delete().eq('user_id', ana.id);
        expect((await factsOf(ana)).nearby_theaters).toBeNull();
      } finally {
        await admin.from('area_checks').delete().eq('area', '727');
        await admin.from('region_theaters').delete().in('region', regions);
      }
    });

    it('replaces a check as a whole, or changes nothing', async () => {
      const next = { ...check, checked_at: '2026-12-31T06:00:00+00:00', showings_on: '2027-01-02' };

      for (const refused of [
        { ...next, theaters: { not: 'a list' } as unknown as [] },
        { ...next, showings_on: null as unknown as string },
      ]) {
        expect((await admin.from('area_checks').upsert(refused)).error).not.toBeNull();
        expect(await storedCheck()).toEqual([check]);
      }
      // Several areas at once are one step too.
      expect((await admin.from('area_checks').upsert([next, { ...next, area: 'bad' }])).error?.code).toBe('23514');
      expect(await storedCheck()).toEqual([check]);

      expect((await admin.from('area_checks').upsert({ ...next, theaters: [] })).error).toBeNull();
      expect(await storedCheck()).toEqual([{ ...next, theaters: [] }]);
    });

    it('remembers an area that takes too many lookups', async () => {
      expect((await admin.from('area_checks').upsert({ ...check, theaters: null })).error).toBeNull();
      expect(await storedCheck()).toEqual([{ ...check, theaters: null }]);
      expect((await admin.from('area_checks').select('area').eq('area', AREA).is('theaters', null)).data)
        .toEqual([{ area: AREA }]);
    });
  });
});
