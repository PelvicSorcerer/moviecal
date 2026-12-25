/** MOV-332: atomic, idempotent invite acceptance on a disposable database. */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';
import { createSupabaseWatchlistRepository } from '../src/lib/supabase/watchlist';
import {
  acceptWatchlistInvite,
  createSharedWatchlist,
  createSharedWatchlistInviteLink,
  hashWatchlistInviteToken,
  revokeSharedWatchlistInviteLink,
  WatchlistNotFoundError,
} from '../src/lib/watchlist';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!new Set([
  'http://127.0.0.1:54321', 'http://localhost:54321',
  'http://[::1]:54321', 'https://utaxvnghaqungrvrqnbc.supabase.co',
]).has((url ?? '').replace(/\/$/, ''))) {
  throw new Error('MOV-332 real-stack tests require local Supabase or moviecal-ci-dev.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, serviceKey, options);
type Client = ReturnType<typeof createClient<Database>>;
type User = { id: string; client: Client };
const users: User[] = [];
const UNAVAILABLE = {
  message: 'Invite link is invalid or expired.',
  name: WatchlistNotFoundError.name,
  status: 404,
};

async function makeUser(): Promise<User> {
  const runId = randomUUID();
  const credentials = {
    email: `rs-mov332-${runId}@moviecal.test`,
    password: `Moviecal-${runId}-Aa1!`,
  };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  const user = { id: created.data.user!.id, client };
  users.push(user);
  return user;
}

function repositoryFor(user: User) {
  return createSupabaseWatchlistRepository({ adminClient: admin, userClient: user.client });
}

function accept(user: User, token: string) {
  return acceptWatchlistInvite({ actorUserId: user.id, repository: repositoryFor(user), token });
}

async function membership(watchlistId: string, userId: string) {
  const result = await admin.from('watchlist_memberships')
    .select('id, role, accepted_at, invited_by_user_id')
    .eq('watchlist_id', watchlistId).eq('user_id', userId).maybeSingle();
  expect(result.error).toBeNull();
  return result.data;
}

describe('atomic invite acceptance — real database', () => {
  let owner: User;
  let member: User;
  let latecomer: User;
  let listId: string;

  async function issueToken(watchlistId = listId) {
    const { inviteUrl } = await createSharedWatchlistInviteLink({
      actorUserId: owner.id, baseUrl: 'https://moviecal.test',
      repository: repositoryFor(owner), watchlistId,
    });
    return decodeURIComponent(new URL(inviteUrl).pathname.split('/').pop()!);
  }

  beforeAll(async () => {
    [owner, member, latecomer] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    listId = (await createSharedWatchlist({
      name: 'MOV-332', repository: repositoryFor(owner), userId: owner.id,
    })).id;
  }, 60_000);

  afterAll(async () => {
    for (const user of users) {
      expect((await user.client.auth.signOut()).error).toBeNull();
      expect((await admin.auth.admin.deleteUser(user.id)).error).toBeNull();
    }
  }, 60_000);

  it('joins once, then repeats and survives rotation without any change', async () => {
    const token = await issueToken();
    await expect(accept(member, token)).resolves.toMatchObject({
      joined: true, watchlist: { id: listId, kind: 'shared', name: 'MOV-332', ownerUserId: owner.id },
    });
    const joined = await membership(listId, member.id);
    expect(joined).toMatchObject({ role: 'editor', invited_by_user_id: owner.id });
    expect(joined?.accepted_at).not.toBeNull();

    await expect(accept(member, token)).resolves.toMatchObject({ joined: false });
    expect(await membership(listId, member.id)).toEqual(joined);

    const ownerRow = await membership(listId, owner.id);
    await expect(accept(owner, token)).resolves.toMatchObject({ joined: false });
    expect(await membership(listId, owner.id)).toEqual(ownerRow);

    // Rotation retires the old link for everyone, but not the access it granted.
    const rotated = await issueToken();
    await expect(accept(member, token)).rejects.toMatchObject(UNAVAILABLE);
    await expect(accept(latecomer, token)).rejects.toMatchObject(UNAVAILABLE);
    expect(await membership(listId, latecomer.id)).toBeNull();
    expect(await membership(listId, member.id)).toEqual(joined);
    await expect(accept(member, rotated)).resolves.toMatchObject({ joined: false });
    expect(await membership(listId, member.id)).toEqual(joined);
  }, 60_000);

  it('gives revoked, expired, unknown, and malformed links one response and no member', async () => {
    const outsider = await makeUser();
    const revoked = await issueToken();
    await revokeSharedWatchlistInviteLink({
      actorUserId: owner.id, repository: repositoryFor(owner), watchlistId: listId,
    });

    const expired = await issueToken();
    // Still inside the seven-day check constraint, but already past its expiry.
    const aged = await admin.from('watchlist_invite_links').update({
      created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      expires_at: new Date(Date.now() - 1000).toISOString(),
    }).eq('token_hash', hashWatchlistInviteToken(expired)).select('id');
    expect(aged.error).toBeNull();
    expect(aged.data).toHaveLength(1);

    for (const token of [revoked, expired, randomUUID().replace(/-/g, ''), '', 'x', '../../etc']) {
      await expect(accept(outsider, token)).rejects.toMatchObject(UNAVAILABLE);
    }
    for (const hash of ['not-a-hash', 'A'.repeat(64), hashWatchlistInviteToken(randomUUID())]) {
      const direct = await outsider.client.rpc('accept_watchlist_invite', {
        acting_user_id: outsider.id, invite_token_hash: hash,
      });
      expect(direct.error).toBeNull();
      expect(direct.data).toEqual([]);
    }
    expect(await membership(listId, outsider.id)).toBeNull();
  }, 60_000);

  it('accepts a pending row in place and binds the joiner to the JWT subject', async () => {
    const pending = await makeUser();
    const seeded = await admin.from('watchlist_memberships').insert({
      watchlist_id: listId, user_id: pending.id, role: 'editor', accepted_at: null,
    }).select('id').single();
    expect(seeded.error).toBeNull();
    const token = await issueToken();
    const tokenHash = hashWatchlistInviteToken(token);

    // Neither anon, the service role, nor another user's id can join anyone.
    const impersonation = await pending.client.rpc('accept_watchlist_invite', {
      acting_user_id: latecomer.id, invite_token_hash: tokenHash,
    });
    expect(impersonation.error?.code).toBe('42501');
    const anon = await createClient<Database>(url, anonKey, options).rpc('accept_watchlist_invite', {
      acting_user_id: pending.id, invite_token_hash: tokenHash,
    });
    expect(anon.error).not.toBeNull();
    const service = await admin.rpc('accept_watchlist_invite', {
      acting_user_id: pending.id, invite_token_hash: tokenHash,
    });
    expect(service.error).not.toBeNull();
    expect((await membership(listId, pending.id))?.accepted_at).toBeNull();
    expect(await membership(listId, latecomer.id)).toBeNull();

    await expect(accept(pending, token)).resolves.toMatchObject({ joined: true });
    expect(await membership(listId, pending.id)).toMatchObject({
      id: seeded.data!.id, invited_by_user_id: owner.id, role: 'editor',
    });
    expect((await membership(listId, pending.id))?.accepted_at).not.toBeNull();
  }, 60_000);

  it('never adds a member through a link whose revocation won a concurrent race', async () => {
    const rounds = 6;
    const racers = await Promise.all(Array.from({ length: rounds }, makeUser));

    for (const racer of racers) {
      const token = await issueToken();
      const [accepted, revoked] = await Promise.allSettled([
        accept(racer, token),
        revokeSharedWatchlistInviteLink({
          actorUserId: owner.id, repository: repositoryFor(owner), watchlistId: listId,
        }),
      ]);
      expect(revoked.status).toBe('fulfilled');
      const row = await membership(listId, racer.id);

      // Serialized on the list lock: acceptance either committed before the
      // revoke (a member) or saw it (the uniform refusal and no member).
      if (accepted.status === 'fulfilled') {
        expect(accepted.value.joined).toBe(true);
        expect(row?.accepted_at).not.toBeNull();
      } else {
        expect(accepted.reason).toMatchObject(UNAVAILABLE);
        expect(row).toBeNull();
      }

      // Once revocation has returned, the link is dead for everyone.
      await expect(accept(racer, token)).rejects.toMatchObject(UNAVAILABLE);
      const bystander = await makeUser();
      await expect(accept(bystander, token)).rejects.toMatchObject(UNAVAILABLE);
      expect(await membership(listId, bystander.id)).toBeNull();
    }

    const live = await admin.from('watchlist_invite_links').select('id')
      .eq('watchlist_id', listId).is('revoked_at', null);
    expect(live.error).toBeNull();
    expect(live.data).toEqual([]);
  }, 120_000);

  it('lets concurrent acceptances of one live link each join exactly once', async () => {
    const token = await issueToken();
    const joiners = await Promise.all([makeUser(), makeUser(), makeUser()]);
    const results = await Promise.all([
      ...joiners.map((joiner) => accept(joiner, token)),
      accept(joiners[0], token),
    ]);

    expect(results.filter((result) => result.joined)).toHaveLength(joiners.length);
    const rows = await admin.from('watchlist_memberships').select('user_id')
      .eq('watchlist_id', listId).in('user_id', joiners.map((joiner) => joiner.id));
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(joiners.length);
  }, 60_000);
});
