/** MOV-715: what the database's refusals become, and that nothing about a vote is logged. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSupabaseVoteRepository } from '../src/lib/supabase/watchlist-vote';

function repositoryWith(...codes: Array<string | null>) {
  const rpc = vi.fn();
  for (const code of codes) {
    rpc.mockResolvedValueOnce({ data: null, error: code && { code, message: 'secret detail' } });
  }

  return {
    rpc,
    votes: createSupabaseVoteRepository({ adminClient: {} as never, userClient: { rpc } as never }),
  };
}

describe('the vote repository', () => {
  const log = vi.spyOn(console, 'error');
  afterEach(() => expect(log).not.toHaveBeenCalled());

  it('says a list isn’t there when the database says it isn’t theirs', async () => {
    const calls = [
      repositoryWith('42501').votes.listPeople('list'), repositoryWith('42501').votes.setName('list', 'Ana'),
      repositoryWith('42501').votes.readPick('list'), repositoryWith('42501').votes.setPick('list', 1),
    ];
    for (const refused of calls) await expect(refused).rejects.toMatchObject({ code: 'list_not_found', status: 404 });
  });

  it('tries again when someone was leaving at that moment, and says so when a movie went', async () => {
    const { rpc, votes } = repositoryWith('55P03', '40P01', null);
    await votes.setPick('list', 1);
    expect(rpc).toHaveBeenCalledTimes(3);
    await expect(repositoryWith('55P03', '55P03', '55P03').votes.setPick('list', 1))
      .rejects.toMatchObject({ code: 'try_again', status: 503 });
    await expect(repositoryWith('22023').votes.setPick('list', 1))
      .rejects.toMatchObject({ code: 'try_again', status: 503 });
  });

  it('hides any other error', async () => {
    await expect(repositoryWith('XX000').votes.setName('list', 'Ana'))
      .rejects.toThrow('Supabase request failed.');
  });
});
