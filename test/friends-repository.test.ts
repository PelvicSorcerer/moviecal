import { describe, expect, it, vi } from 'vitest';

import { createSupabaseFriendsRepository } from '../src/lib/supabase/friends';

function repositoryWith(...codes: Array<string | null>) {
  const rpc = vi.fn();
  for (const code of codes) {
    rpc.mockResolvedValueOnce({ data: null, error: code && { code, message: 'secret detail' } });
  }

  return {
    friends: createSupabaseFriendsRepository({
      adminClient: {} as never, userClient: { rpc } as never,
    }),
    rpc,
  };
}

describe('choosing a list in the friends repository', () => {
  it('tries again when someone was leaving at that moment', async () => {
    const { friends, rpc } = repositoryWith('55P03', '40P01', null);
    expect(await friends.setListCounts('circle', 'list', true)).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenLastCalledWith(
      'set_named_friend_circle_list_counts',
      { counts: true, target_circle_id: 'circle', target_watchlist_id: 'list' },
    );

    await expect(repositoryWith('55P03', '55P03', '55P03').friends.setListCounts('circle', 'list', true))
      .rejects.toMatchObject({ code: 'try_again', status: 503 });
  });

  it('says a refusal is one, and hides any other error', async () => {
    const { friends, rpc } = repositoryWith('42501');
    expect(await friends.setListCounts('circle', 'list', false)).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);

    await expect(repositoryWith('XX000').friends.setListCounts('circle', 'list', false))
      .rejects.toThrow('Supabase request failed.');
  });
});

describe('several circles in the friends repository', () => {
  it('leaves quietly when they are not in it any more, and hides any other error', async () => {
    const { friends, rpc } = repositoryWith('42501');
    await friends.leaveCircle('circle');
    expect(rpc).toHaveBeenCalledWith('leave_named_friend_circle', { target_circle_id: 'circle' });

    await expect(repositoryWith('XX000').friends.leaveCircle('circle'))
      .rejects.toThrow('Supabase request failed.');
  });

  it('says when someone is in as many circles as they can be', async () => {
    await expect(repositoryWith('MC006').friends.createAnotherCircle('Film club', 'Ana'))
      .rejects.toMatchObject({ code: 'too_many_circles', status: 409 });
    await expect(repositoryWith('MC006').friends.joinAnotherCircle('hash', 'Ana'))
      .rejects.toMatchObject({ code: 'too_many_circles', status: 409 });
  });
});
