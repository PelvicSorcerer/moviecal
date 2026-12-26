import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { hashWatchlistInviteToken, type WatchlistRepository } from '../src/lib/watchlist';
import { buildWatchlistSummary, createSharedWatchlistReadRepository, SHARED_WATCHLIST_NAME } from './support';

const mocks = vi.hoisted(() => ({
  resolveAuthTokensWithClient: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
}));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));

vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
  createServerSupabaseServiceRoleClient: mocks.createServerSupabaseServiceRoleClient,
}));

vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

const TOKEN = 'made-up-invite-token-0123456789a';
const UNAVAILABLE = { error: 'Invite link is invalid or expired.' };
const HOUR = 60 * 60 * 1000;
const SHARED_LIST = buildWatchlistSummary({
  canEdit: true,
  id: TEST_WATCHLIST_IDS.SHARED,
  kind: 'shared',
  name: SHARED_WATCHLIST_NAME,
  ownerUserId: TEST_USER_IDS.OWNER,
});

type Endpoint = 'preview' | 'accept';
const ENDPOINTS: Endpoint[] = ['preview', 'accept'];

/** One link to the shared list, and the members the accept RPC has added. */
function createInviteWorld() {
  const link = { expiresAt: Date.now() + HOUR, revoked: false };
  const joined = new Set<string>();
  const base = createSharedWatchlistReadRepository();
  const isLive = (tokenHash: string) =>
    tokenHash === hashWatchlistInviteToken(TOKEN)
    && !link.revoked
    && link.expiresAt > Date.now();
  const getWatchlistAccess: WatchlistRepository['getWatchlistAccess'] = async (userId, listId) =>
    joined.has(userId) && listId === SHARED_LIST.id
      ? { canEdit: true, status: 'authorized', watchlist: SHARED_LIST }
      : base.getWatchlistAccess(userId, listId);
  const acceptInviteByTokenHash = vi.fn<WatchlistRepository['acceptInviteByTokenHash']>(
    async ({ actorUserId, tokenHash }) => {
      if (!isLive(tokenHash)) {
        return null;
      }

      const access = await getWatchlistAccess(actorUserId, SHARED_LIST.id);
      joined.add(actorUserId);

      return { joined: access.status !== 'authorized', watchlist: SHARED_LIST };
    },
  );
  const findInviteLinkByTokenHash = vi.fn<WatchlistRepository['findInviteLinkByTokenHash']>(
    async (tokenHash) => tokenHash === hashWatchlistInviteToken(TOKEN)
      ? {
          inviteLink: {
            createdAt: new Date(link.expiresAt - 7 * 24 * HOUR).toISOString(),
            createdByUserId: TEST_USER_IDS.OWNER,
            expiresAt: new Date(link.expiresAt).toISOString(),
            id: 'invite-1',
            revokedAt: link.revoked ? new Date().toISOString() : null,
            watchlistId: SHARED_LIST.id,
          },
          watchlist: SHARED_LIST,
        }
      : null,
  );
  const repository: WatchlistRepository = {
    ...base, acceptInviteByTokenHash, findInviteLinkByTokenHash, getWatchlistAccess,
  };

  return { acceptInviteByTokenHash, findInviteLinkByTokenHash, joined, link, repository };
}

let world = createInviteWorld();

function signInAs(userId: string | null): void {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: userId ? { id: userId } : null,
  });
}

async function send(
  endpoint: Endpoint,
  body: string = JSON.stringify({ token: TOKEN }),
  headers: Record<string, string> = { authorization: 'Bearer valid-token' },
) {
  const { POST } = endpoint === 'preview'
    ? await import('../src/app/api/v1/invites/preview/route')
    : await import('../src/app/api/v1/invites/accept/route');

  return POST(new Request(`https://moviecal.test/api/v1/invites/${endpoint}`, {
    body, headers, method: 'POST',
  }));
}

describe('v1 invite preview and accept routes (mobile Bearer surface)', () => {
  const consoleSpies = (['error', 'warn', 'info', 'log'] as const)
    .map((method) => vi.spyOn(console, method));

  beforeEach(() => {
    vi.clearAllMocks();
    world = createInviteWorld();
    signInAs(TEST_USER_IDS.OUTSIDER);
    mocks.createServerSupabaseClient.mockReturnValue({ name: 'user-client' });
    mocks.createServerSupabaseServiceRoleClient.mockReturnValue({ name: 'admin-client' });
    mocks.createSupabaseWatchlistRepository.mockReturnValue(world.repository);
  });

  afterEach(() => {
    // No request in this file, successful or not, may log anything.
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }

    vi.resetModules();
  });

  it.each(ENDPOINTS)('%s returns 401 before building a repository', async (endpoint) => {
    const body = JSON.stringify({ token: TOKEN });
    const missing = await send(endpoint, body, {});
    const cookieOnly = await send(endpoint, body, { cookie: 'sb-access-token=valid-token' });
    signInAs(null);
    const invalid = await send(endpoint);

    for (const response of [missing, cookieOnly, invalid]) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: 'Unauthorized.' });
    }
    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });

  it('previews only the name and calendar effect, and joins nobody', async () => {
    const response = await send('preview');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      addsToCalendar: true,
      alreadyJoined: false,
      watchlist: { name: SHARED_WATCHLIST_NAME },
    });
    expect(world.acceptInviteByTokenHash).not.toHaveBeenCalled();
    expect(world.joined.size).toBe(0);
  });

  it.each([
    [TEST_USER_IDS.OWNER, true],
    [TEST_USER_IDS.COLLABORATOR, true],
    [TEST_USER_IDS.PENDING_INVITEE, false],
  ])('tells %s whether they already joined: %s', async (userId, alreadyJoined) => {
    signInAs(userId);

    await expect((await send('preview')).json()).resolves.toMatchObject({
      addsToCalendar: !alreadyJoined, alreadyJoined,
    });
  });

  it('joins once as the bearer, and repeats without a change', async () => {
    const first = await send('accept');
    const again = await send('accept');

    expect([first.status, again.status]).toEqual([200, 200]);
    await expect(first.json()).resolves.toEqual({ joined: true, watchlist: SHARED_LIST });
    await expect(again.json()).resolves.toEqual({ joined: false, watchlist: SHARED_LIST });
    expect(world.acceptInviteByTokenHash).toHaveBeenCalledWith({
      actorUserId: TEST_USER_IDS.OUTSIDER, tokenHash: hashWatchlistInviteToken(TOKEN),
    });
    await expect((await send('preview')).json()).resolves.toMatchObject({ alreadyJoined: true });
  });

  it('refuses a link revoked between preview and accept', async () => {
    expect((await send('preview')).status).toBe(200);
    world.link.revoked = true;

    const response = await send('accept');

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual(UNAVAILABLE);
    expect(world.joined.size).toBe(0);
  });

  describe.each(ENDPOINTS)('%s with a link that cannot be used', (endpoint) => {
    it.each([
      ['revoked', () => { world.link.revoked = true; }],
      ['expired', () => { world.link.expiresAt = Date.now() - 1; }],
    ])('answers a %s link with the uniform 404, even for a member', async (_, retire) => {
      retire();

      for (const userId of [TEST_USER_IDS.OUTSIDER, TEST_USER_IDS.COLLABORATOR]) {
        signInAs(userId);
        const response = await send(endpoint);
        expect(response.status).toBe(404);
        await expect(response.json()).resolves.toEqual(UNAVAILABLE);
      }
    });

    it('answers an unknown token with the uniform 404', async () => {
      const response = await send(endpoint, JSON.stringify({ token: `${TOKEN}-other` }));

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual(UNAVAILABLE);
    });

    it.each([
      '', 'not json', 'null', '[]', '{}', '{"token":42}', '{"token":""}', '{"token":"short"}',
      '{"token":"../../../etc/passwd-0123"}', JSON.stringify({ token: 'a'.repeat(129) }),
    ])('answers malformed body %j with the same 404 and no lookup', async (body) => {
      const response = await send(endpoint, body);

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual(UNAVAILABLE);
      expect(world.findInviteLinkByTokenHash).not.toHaveBeenCalled();
      expect(world.acceptInviteByTokenHash).not.toHaveBeenCalled();
    });

    it('hides an unexpected failure', async () => {
      const failure = async () => { throw new Error(`failed for ${TOKEN}`); };
      world.findInviteLinkByTokenHash.mockImplementation(failure);
      world.acceptInviteByTokenHash.mockImplementation(failure);

      const response = await send(endpoint);

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({ error: 'Internal server error.' });
    });
  });

  it('treats a list deleted during the preview as an unavailable link', async () => {
    mocks.createSupabaseWatchlistRepository.mockReturnValue({
      ...world.repository, getWatchlistAccess: async () => ({ status: 'not_found' }),
    });

    const response = await send('preview');

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual(UNAVAILABLE);
  });
});
