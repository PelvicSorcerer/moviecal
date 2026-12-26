/**
 * MOV-345: bearer invite preview and acceptance on a disposable database, with
 * the cookie path's shared operation racing the same link.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { POST as acceptRoute } from '../src/app/api/v1/invites/accept/route';
import { POST as previewRoute } from '../src/app/api/v1/invites/preview/route';
import type { Database } from '../src/lib/supabase/database';
import { createServerSupabaseClient } from '../src/lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../src/lib/supabase/watchlist';
import {
  acceptWatchlistInvite,
  createSharedWatchlist,
  createSharedWatchlistInviteLink,
  hashWatchlistInviteToken,
  revokeSharedWatchlistInviteLink,
} from '../src/lib/watchlist';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const reachable = await fetch(`${url}/rest/v1/`, { signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

type User = { bearer: string; email: string; id: string };
const LIST_NAME = 'MOV-345 movie night';
const UNAVAILABLE = { status: 404, body: { error: 'Invite link is invalid or expired.' } };

describe.skipIf((!reachable || !anonKey || !serviceKey) && !process.env.CI)(
  'MOV-345 bearer invite preview and acceptance',
  () => {
    const admin = createClient<Database>(url, serviceKey, options);
    const users: User[] = [];
    let owner: User;
    let listId = '';

    async function makeUser(): Promise<User> {
      const runId = randomUUID();
      const credentials = { email: `mov345-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
      const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      expect(created.error).toBeNull();
      const user = { bearer: '', email: credentials.email, id: created.data.user!.id };
      users.push(user); // cleanup covers partial setup
      const signedIn = await createClient<Database>(url, anonKey, options)
        .auth.signInWithPassword(credentials);
      expect(signedIn.error).toBeNull();
      user.bearer = signedIn.data.session!.access_token;
      return user;
    }

    const repositoryFor = (user: User) => createSupabaseWatchlistRepository({
      adminClient: admin, userClient: createServerSupabaseClient(user.bearer),
    });

    async function call(route: typeof acceptRoute, user: User, token: string) {
      const response = await route(new Request('https://moviecal.test/api/v1/invites', {
        body: JSON.stringify({ token }),
        headers: { authorization: `Bearer ${user.bearer}` },
        method: 'POST',
      }));
      return { status: response.status, body: await response.json() };
    }

    async function issueToken() {
      const { inviteUrl } = await createSharedWatchlistInviteLink({
        actorUserId: owner.id, baseUrl: 'https://moviecal.test',
        repository: repositoryFor(owner), watchlistId: listId,
      });
      return new URL(inviteUrl).pathname.split('/').pop()!;
    }

    const revoke = () => revokeSharedWatchlistInviteLink({
      actorUserId: owner.id, repository: repositoryFor(owner), watchlistId: listId,
    });

    async function memberships(userId: string) {
      const result = await admin.from('watchlist_memberships').select('id, role, accepted_at')
        .eq('watchlist_id', listId).eq('user_id', userId);
      expect(result.error).toBeNull();
      return result.data!;
    }

    beforeAll(async () => {
      expect(reachable, 'real-stack requires a reachable disposable Supabase').toBe(true);
      owner = await makeUser();
      listId = (await createSharedWatchlist({
        name: LIST_NAME, repository: repositoryFor(owner), userId: owner.id,
      })).id;
    }, 60_000);

    afterAll(async () => {
      for (const user of users) await admin.auth.admin.deleteUser(user.id);
    }, 60_000);

    it('previews without joining, joins once, then repeats without a change', async () => {
      const guest = await makeUser();
      const token = await issueToken();

      const preview = await call(previewRoute, guest, token);
      expect(preview).toEqual({
        status: 200,
        body: { addsToCalendar: true, alreadyJoined: false, watchlist: { name: LIST_NAME } },
      });
      expect(await memberships(guest.id)).toEqual([]);

      const joined = await call(acceptRoute, guest, token);
      expect(joined).toMatchObject({ status: 200, body: { joined: true, watchlist: { id: listId } } });
      expect(JSON.stringify(joined.body)).not.toContain(owner.email);
      const rows = await memberships(guest.id);
      expect(rows).toMatchObject([{ role: 'editor' }]);
      expect(rows[0].accepted_at).not.toBeNull();

      expect(await call(acceptRoute, guest, token)).toMatchObject({ status: 200, body: { joined: false } });
      expect(await memberships(guest.id)).toEqual(rows);
      expect((await call(previewRoute, guest, token)).body)
        .toMatchObject({ addsToCalendar: false, alreadyJoined: true });
    }, 60_000);

    it('gives rotated, revoked, expired, and malformed links one response', async () => {
      const guest = await makeUser();
      const rotated = await issueToken();
      const revoked = await issueToken();
      await revoke();
      const expired = await issueToken();
      // Still inside the seven-day check constraint, but already past its expiry.
      const aged = await admin.from('watchlist_invite_links').update({
        created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
        expires_at: new Date(Date.now() - 1000).toISOString(),
      }).eq('token_hash', hashWatchlistInviteToken(expired)).select('id');
      expect(aged.error).toBeNull();
      expect(aged.data).toHaveLength(1);

      for (const token of [rotated, revoked, expired, 'malformed']) {
        expect(await call(previewRoute, guest, token)).toEqual(UNAVAILABLE);
        expect(await call(acceptRoute, guest, token)).toEqual(UNAVAILABLE);
      }
      expect(await memberships(guest.id)).toEqual([]);
    }, 60_000);

    it('joins exactly once when the bearer and cookie paths race', async () => {
      const guest = await makeUser();
      const token = await issueToken();
      // The cookie route is a thin transport over this same operation.
      const [bearer, cookie] = await Promise.all([
        call(acceptRoute, guest, token),
        acceptWatchlistInvite({ actorUserId: guest.id, repository: repositoryFor(guest), token }),
      ]);

      expect(bearer.status).toBe(200);
      expect([bearer.body.joined, cookie.joined].filter(Boolean)).toHaveLength(1);
      expect(await memberships(guest.id)).toHaveLength(1);
    }, 60_000);

    it('never joins through a link whose revocation won the race', async () => {
      const guests = await Promise.all(Array.from({ length: 4 }, makeUser));

      for (const guest of guests) {
        const token = await issueToken();
        const [accepted] = await Promise.all([call(acceptRoute, guest, token), revoke()]);

        if (accepted.status === 200) {
          expect(accepted.body.joined).toBe(true);
          expect(await memberships(guest.id)).toHaveLength(1);
        } else {
          expect(accepted).toEqual(UNAVAILABLE);
          expect(await memberships(guest.id)).toEqual([]);
        }
        expect(await call(acceptRoute, guest, token)).toEqual(UNAVAILABLE);
      }
    }, 120_000);
  },
);
