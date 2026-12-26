import { describe, expect, it, vi } from 'vitest';
import type { PostgrestError } from '@supabase/supabase-js';

import type { ServerSupabaseClient } from '../src/lib/supabase/server';
import { createInvitesAggregate } from '../src/lib/supabase/watchlist/invites';
import { WatchlistDataError } from '../src/lib/watchlist';

const SUPABASE_ERROR: PostgrestError = {
  code: 'P0001',
  message: 'DB error',
  details: '',
  hint: '',
  name: 'PostgrestError',
};

const VALID_INVITE_ROW = {
  id: 'invite-1',
  watchlist_id: 'watchlist-1',
  created_by_user_id: 'user-1',
  token_hash: 'abc123hash',
  created_at: '2026-06-20T00:00:00.000Z',
  expires_at: '2026-07-20T00:00:00.000Z',
  revoked_at: null,
};

const VALID_WATCHLIST_ROW = {
  id: 'watchlist-1',
  owner_user_id: 'user-1',
  kind: 'shared',
  name: 'Shared list',
};

function makeChain(result: { data: unknown; error: PostgrestError | null }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: Record<string, any> = {
    select: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
    then: (resolve: (v: typeof result) => void) => Promise.resolve(result).then(resolve),
    catch: (reject: (e: unknown) => void) => Promise.resolve(result).catch(reject),
  };
  return chain;
}

function mockClient(result: { data: unknown; error: PostgrestError | null }) {
  return {
    from: vi.fn(() => makeChain(result)),
  } as unknown as ServerSupabaseClient;
}

describe('createInvitesAggregate — rotateInviteLink', () => {
  it('uses the caller-scoped atomic RPC and maps its result', async () => {
    const adminClient = mockClient({ data: null, error: null });
    const userClient = { rpc: vi.fn().mockResolvedValue({ data: VALID_INVITE_ROW, error: null }) } as unknown as ServerSupabaseClient;
    const { rotateInviteLink } = createInvitesAggregate({ adminClient, userClient });

    const result = await rotateInviteLink({
      tokenHash: 'abc123hash', watchlistId: 'watchlist-1',
    });

    expect(result).toEqual({
      createdAt: '2026-06-20T00:00:00.000Z',
      createdByUserId: 'user-1',
      expiresAt: '2026-07-20T00:00:00.000Z',
      id: 'invite-1',
      revokedAt: null,
      watchlistId: 'watchlist-1',
    });
    expect(userClient.rpc).toHaveBeenCalledWith('rotate_watchlist_invite_link', {
      target_watchlist_id: 'watchlist-1', new_token_hash: 'abc123hash',
    });
    expect(adminClient.from).not.toHaveBeenCalled();
  });

  it('passes null for revocation and does not log a failed rotation', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const adminClient = mockClient({ data: null, error: SUPABASE_ERROR });
    const userClient = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: {
        id: null, watchlist_id: null, created_by_user_id: null,
        token_hash: null, created_at: null, expires_at: null, revoked_at: null,
      }, error: null })
      .mockResolvedValueOnce({ data: null, error: SUPABASE_ERROR }) } as unknown as ServerSupabaseClient;
    const { rotateInviteLink } = createInvitesAggregate({ adminClient, userClient });
    await expect(rotateInviteLink({ tokenHash: null, watchlistId: 'watchlist-1' })).resolves.toBeNull();
    await expect(rotateInviteLink({ tokenHash: 'abc123hash', watchlistId: 'watchlist-1' }))
      .rejects.toThrow(WatchlistDataError);
    expect(userClient.rpc).toHaveBeenCalledWith('rotate_watchlist_invite_link', {
      target_watchlist_id: 'watchlist-1', new_token_hash: null,
    });
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

describe('createInvitesAggregate — acceptInviteByTokenHash', () => {
  const TOKEN_HASH = 'a'.repeat(64);

  function userClientReturning(...results: { data: unknown; error: PostgrestError | null }[]) {
    const rpc = vi.fn();
    for (const result of results) {
      rpc.mockResolvedValueOnce(result);
    }
    return { rpc } as unknown as ServerSupabaseClient & { rpc: ReturnType<typeof vi.fn> };
  }

  it('calls the atomic RPC with the user client and maps the joined list', async () => {
    const adminClient = mockClient({ data: null, error: null });
    const userClient = userClientReturning({
      data: [{ joined: true, watchlist_id: 'watchlist-1', owner_user_id: 'user-1', kind: 'shared', name: 'Shared list' }],
      error: null,
    });
    const { acceptInviteByTokenHash } = createInvitesAggregate({ adminClient, userClient });

    await expect(acceptInviteByTokenHash({ actorUserId: 'user-2', tokenHash: TOKEN_HASH }))
      .resolves.toEqual({
        joined: true,
        watchlist: {
          canEdit: true, id: 'watchlist-1', kind: 'shared', name: 'Shared list', ownerUserId: 'user-1',
        },
      });
    expect(userClient.rpc).toHaveBeenCalledWith('accept_watchlist_invite', {
      acting_user_id: 'user-2', invite_token_hash: TOKEN_HASH,
    });
    // No service-role read or write can bypass the locked recheck.
    expect(adminClient.from).not.toHaveBeenCalled();
  });

  it('maps an empty result to null and refuses a malformed one', async () => {
    const adminClient = mockClient({ data: null, error: null });
    const userClient = userClientReturning(
      { data: [], error: null },
      { data: null, error: null },
      { data: [{ watchlist_id: 'watchlist-1' }], error: null },
    );
    const { acceptInviteByTokenHash } = createInvitesAggregate({ adminClient, userClient });
    const args = { actorUserId: 'user-2', tokenHash: TOKEN_HASH };

    await expect(acceptInviteByTokenHash(args)).resolves.toBeNull();
    await expect(acceptInviteByTokenHash(args)).rejects.toThrow(WatchlistDataError);
    await expect(acceptInviteByTokenHash(args)).rejects.toThrow(WatchlistDataError);
  });

  it('does not log a failed acceptance, which could echo the hash', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const adminClient = mockClient({ data: null, error: null });
    const userClient = userClientReturning({ data: null, error: SUPABASE_ERROR });
    const { acceptInviteByTokenHash } = createInvitesAggregate({ adminClient, userClient });

    await expect(acceptInviteByTokenHash({ actorUserId: 'user-2', tokenHash: TOKEN_HASH }))
      .rejects.toThrow(WatchlistDataError);
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

describe('createInvitesAggregate — getActiveInviteLinkForWatchlist', () => {
  it('returns a mapped WatchlistInviteLink when found', async () => {
    const adminClient = mockClient({ data: VALID_INVITE_ROW, error: null });
    const { getActiveInviteLinkForWatchlist } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    const result = await getActiveInviteLinkForWatchlist('watchlist-1');

    expect(result).not.toBeNull();
    expect(result!.id).toBe('invite-1');
    expect(adminClient.from).toHaveBeenCalledWith('watchlist_invite_links');
  });

  it('returns null when no active invite link found', async () => {
    const adminClient = mockClient({ data: null, error: null });
    const { getActiveInviteLinkForWatchlist } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    await expect(getActiveInviteLinkForWatchlist('watchlist-1')).resolves.toBeNull();
  });

  it('throws WatchlistDataError on a PostgrestError', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const adminClient = mockClient({ data: null, error: SUPABASE_ERROR });
    const { getActiveInviteLinkForWatchlist } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    await expect(getActiveInviteLinkForWatchlist('watchlist-1')).rejects.toThrow(
      WatchlistDataError,
    );
    consoleSpy.mockRestore();
  });
});

describe('createInvitesAggregate — findInviteLinkByTokenHash', () => {
  it('returns null when no invite link matches the token hash', async () => {
    const adminClient = mockClient({ data: null, error: null });
    const { findInviteLinkByTokenHash } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    await expect(findInviteLinkByTokenHash('unknown-hash')).resolves.toBeNull();
  });

  it('returns the resolved invite with invite link and watchlist', async () => {
    const fromMock = vi.fn();
    fromMock
      .mockReturnValueOnce(makeChain({ data: VALID_INVITE_ROW, error: null }))
      .mockReturnValueOnce(makeChain({ data: VALID_WATCHLIST_ROW, error: null }));

    const adminClient = { from: fromMock } as unknown as ServerSupabaseClient;
    const { findInviteLinkByTokenHash } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    const result = await findInviteLinkByTokenHash('abc123hash');

    expect(result).not.toBeNull();
    expect(result!.inviteLink.id).toBe('invite-1');
    expect(result!.watchlist.id).toBe('watchlist-1');
  });

  it('returns null when the watchlist is not found for the invite', async () => {
    const fromMock = vi.fn();
    fromMock
      .mockReturnValueOnce(makeChain({ data: VALID_INVITE_ROW, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: null }));

    const adminClient = { from: fromMock } as unknown as ServerSupabaseClient;
    const { findInviteLinkByTokenHash } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    await expect(findInviteLinkByTokenHash('abc123hash')).resolves.toBeNull();
  });

  it('throws WatchlistDataError without logging when the invite lookup fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const adminClient = mockClient({ data: null, error: SUPABASE_ERROR });
    const { findInviteLinkByTokenHash } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    await expect(findInviteLinkByTokenHash('abc123hash')).rejects.toThrow(
      WatchlistDataError,
    );
    // The error could echo the hash that was looked up.
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('throws WatchlistDataError when the watchlist lookup fails after finding invite', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fromMock = vi.fn();
    fromMock
      .mockReturnValueOnce(makeChain({ data: VALID_INVITE_ROW, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: SUPABASE_ERROR }));

    const adminClient = { from: fromMock } as unknown as ServerSupabaseClient;
    const { findInviteLinkByTokenHash } = createInvitesAggregate({
      adminClient,
      userClient: adminClient,
    });

    await expect(findInviteLinkByTokenHash('abc123hash')).rejects.toThrow(WatchlistDataError);
    consoleSpy.mockRestore();
  });
});
