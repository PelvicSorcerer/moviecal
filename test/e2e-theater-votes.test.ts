/** MOV-778: the browser tests' stand-in knows votes for a theater, for the screens to come. */
import { afterEach, expect, it, vi } from 'vitest';

import {
  E2E_COLLABORATOR_USER, E2E_USER, E2E_VOTES_COOKIE, E2E_WATCHLIST_COOKIE,
} from '../src/lib/e2e/fixtures';
import { createE2EVotes, E2E_THEATER_REFUSALS } from '../src/lib/e2e/watchlist-votes';
import { getVote, setPick, startVote } from '../src/lib/watchlist-vote';

const LIST = '10000000-0000-4000-8000-00000000000a';
const [ANA, BEN] = ['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002'];
const date = new Date().toISOString().slice(0, 10);

afterEach(() => vi.unstubAllEnvs());

function open() {
  vi.stubEnv('MOVIECAL_E2E_TEST_MODE', '1');
  const cookies = new Map([
    [E2E_VOTES_COOKIE, JSON.stringify({
      listId: LIST,
      people: [{ id: ANA, name: 'Ana', userId: E2E_USER.id }, { id: BEN, name: 'Ben', userId: E2E_COLLABORATOR_USER.id }],
    })],
    [E2E_WATCHLIST_COOKIE, JSON.stringify({ [LIST]: [1, 2].map((id) => ({
      addedAt: `2026-06-1${id}T00:00:00.000Z`, id: `item-${id}`,
      movie: { id, releaseDate: '2001-05-04', title: `Movie ${id}`, tmdbId: id },
    })) })],
  ]);
  const reader = { get: (name: string) => (cookies.has(name) ? { value: cookies.get(name)! } : undefined) };
  const votes = createE2EVotes(reader as never, E2E_USER.id);

  return {
    ...votes,
    change(edit: (state: { vote: { ranOutMovieIds?: number[] } }) => void) {
      votes.save({ cookies: { set: (name: string, value: string) => cookies.set(name, value) } });
      const state = JSON.parse(cookies.get(E2E_VOTES_COOKIE)!);
      edit(state);
      cookies.set(E2E_VOTES_COOKIE, JSON.stringify(state));

      return createE2EVotes(reader as never, E2E_USER.id).repository;
    },
  };
}

it('starts a vote for a theater, and lets a test say what ran out', async () => {
  const votes = open();
  const start = { memberIds: [BEN], place: 'theater', watchlistId: LIST };
  const { vote } = await startVote({ ...start, date, repository: votes.repository, zip: '72712' });
  expect(vote).toMatchObject({ date, place: 'theater', ranOut: 0, zip: '72712' });
  expect(vote.movies.map(({ showings }) => showings?.length)).toEqual([2, 2]);

  const repository = votes.change((state) => { state.vote.ranOutMovieIds = [1]; });
  const later = await getVote({ repository, watchlistId: LIST });
  expect(later).toMatchObject({ movies: [{ movie: { id: 2 } }], ranOut: 1 });
  await expect(setPick({ repository, tmdbId: 1, watchlistId: LIST })).rejects.toMatchObject({ code: 'movie_ran_out' });
});

it('refuses with a ZIP code for each reason', async () => {
  const { repository } = open();
  const codes = await Promise.all(Object.keys(E2E_THEATER_REFUSALS).map((zip) =>
    startVote({ date, memberIds: [BEN], place: 'theater', repository, watchlistId: LIST, zip })
      .then(() => null, ({ code }) => code)));
  expect(codes.sort()).toEqual([
    'nothing_playing', 'showtimes_busy', 'showtimes_limit_reached', 'showtimes_unavailable', 'too_many_lookups', 'unknown_zip',
  ]);
});
