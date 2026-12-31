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
    votes: createSupabaseVoteRepository({ adminClient: {} as never, userClient: { rpc } as never, userId: 'ana' }),
  };
}

type Items = Array<{ id: string; movie_id: number; position: number | null }>;

/** `items` come as the database gives them: by position, those without one last. */
async function readPlaces(everyones: string[] | null, items: Items) {
  const query = { eq: () => query, order: async () => ({ data: items, error: null }), select: () => query };
  const rpc = vi.fn().mockResolvedValue({
    data: everyones && { item_ids: everyones, not_placed_item_ids: [], order_count: 2, people_count: 3 },
    error: null,
  });
  const from = vi.fn(() => query);
  const places = await createSupabaseVoteRepository({
    adminClient: { from } as never, userClient: { rpc } as never, userId: 'ana',
  }).listPlaces('list');
  // Nobody's own order is read, not even the caller's.
  expect(rpc.mock.calls).toEqual([['read_everyones_list_order', { target_watchlist_id: 'list' }]]);
  expect(from.mock.calls).toEqual([['watchlist_items']]);

  return Object.fromEntries(places);
}

describe('the vote repository', () => {
  const log = vi.spyOn(console, 'error');
  afterEach(() => expect(log).not.toHaveBeenCalled());

  it.each([
    ['42501', 'vote_over', 409], ['MC007', 'vote_over', 409], ['MC008', 'answers_closed', 409],
    ['MC010', 'answers_missing', 409], ['22023', 'try_again', 503], ['MC013', 'movie_ran_out', 409],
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

  it('gives places in everyone’s order, else the list’s, counted from 1', async () => {
    const items = [
      { id: 'b', movie_id: 2, position: 4 }, { id: 'a', movie_id: 1, position: 9 },
      { id: 'c', movie_id: 3, position: null },
    ];
    const everyone = (position: number) => ({ order: 'everyone', position });
    const list = (position: number) => ({ order: 'list', position });
    expect(await readPlaces(['c', 'a'], items)).toEqual({ 1: everyone(2), 3: everyone(1) });
    expect(await readPlaces(null, items)).toEqual({ 1: list(2), 2: list(1) });
    expect(await readPlaces(null, [items[2]])).toEqual({});
  });

  it('knows without starting anything whether a vote is under way', async () => {
    const { rpc, votes } = repositoryWith(null);
    expect(await votes.isUnderWay('list')).toBe(true);
    // Without a ZIP code, which the database refuses when there is no vote.
    expect(rpc).toHaveBeenCalledWith('start_watchlist_vote', {
      asked_membership_ids: [], target_movie_ids: [], target_watchlist_id: 'list', vote_place: 'theater',
    });
    expect(await repositoryWith('22023').votes.isUnderWay('list')).toBe(false);
    await expect(repositoryWith('42501').votes.isUnderWay('list')).rejects.toMatchObject({ code: 'list_not_found' });
  });

  it('sends a vote for home as before', async () => {
    const { rpc, votes } = repositoryWith();
    rpc.mockResolvedValue({ data: [], error: null });
    await votes.start('list', ['ben'], [1]);
    await votes.addMovies('vote', [2]);
    expect(rpc.mock.calls).toEqual([
      ['start_watchlist_vote', { asked_membership_ids: ['ben'], target_movie_ids: [1], target_watchlist_id: 'list' }],
      ['add_watchlist_vote_movies', { target_movie_ids: [2], target_vote_id: 'vote' }],
    ]);
  });

  it('hides any other error', async () => {
    await expect(repositoryWith('XX000').votes.saveAnswers('vote', { 1: 'no' }))
      .rejects.toThrow('Supabase request failed.');
  });
});
