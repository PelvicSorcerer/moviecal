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

  it.each([
    ['42501', 'vote_over', 409], ['MC007', 'vote_over', 409], ['MC008', 'answers_closed', 409],
    ['MC010', 'answers_missing', 409], ['22023', 'try_again', 503],
  ])('turns %s for a vote into %s', async (code, expected, status) => {
    await expect(repositoryWith(code).votes.saveAnswers('vote', { 1: 'no' }))
      .rejects.toMatchObject({ code: expected, status });
  });

  it('says a list isn’t there when the database says it isn’t theirs', async () => {
    const calls = [
      repositoryWith('42501').votes.listPeople('list'), repositoryWith('42501').votes.readVote('list'),
      repositoryWith('42501').votes.setName('list', 'Ana'), repositoryWith('42501').votes.start('list', [], []),
      repositoryWith('42501').votes.readPick('list'), repositoryWith('42501').votes.setPick('list', 1),
    ];
    for (const refused of calls) await expect(refused).rejects.toMatchObject({ code: 'list_not_found', status: 404 });
  });

  it('adds nothing, without an error, when not everyone has finished', async () => {
    expect(await repositoryWith('MC009').votes.addMovies('vote', [1])).toBe(false);
    expect(await repositoryWith(null).votes.addMovies('vote', [1])).toBe(true);
  });

  it('tries again when someone was leaving at that moment', async () => {
    const { rpc, votes } = repositoryWith('55P03', '40P01', null);
    await votes.finish('vote');
    expect(rpc).toHaveBeenCalledTimes(3);
    await expect(repositoryWith('55P03', '55P03', '55P03').votes.finish('vote'))
      .rejects.toMatchObject({ code: 'try_again', status: 503 });
  });

  it('hides any other error', async () => {
    await expect(repositoryWith('XX000').votes.saveAnswers('vote', { 1: 'no' }))
      .rejects.toThrow('Supabase request failed.');
  });
});
