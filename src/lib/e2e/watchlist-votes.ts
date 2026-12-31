import { createAccessTokenCookieOptions, type CookieValueReader } from '../auth/cookies';
import { addDays } from '../showtimes/dates';
import type { WatchlistItem, WatchlistMovieRow } from '../watchlist';
import type { VoteAnswer, VoteRepository } from '../watchlist-vote';
import { VoteError, listNotFound, voteOver } from '../watchlist-vote/errors';
import {
  E2E_COOKIE_MAX_AGE_SECONDS,
  E2E_VOTES_COOKIE,
  isE2ETestModeEnabled,
  readE2EWatchedByUser,
  readE2EWatchlistItemsForWatchlist,
} from './fixtures';

/** One shared list's people, vote and pick, which a browser test keeps in its cookie. */
export interface E2EVotesState {
  listId: string;
  people: Array<{ id: string; name: string | null; userId: string }>;
  pick?: { movieId: number; pickedAt: string; pickedBy: string } | null;
  vote?: {
    id: string;
    movieIds: number[];
    people: Array<{ answers: Record<number, VoteAnswer>; finished: boolean; id: string }>;
    startedAt: string;
  } | null;
}

function readState(reader: CookieValueReader): E2EVotesState | null {
  const value = isE2ETestModeEnabled() ? reader.get(E2E_VOTES_COOKIE)?.value : undefined;

  return value ? JSON.parse(value) as E2EVotesState : null;
}

const toRow = ({ movie }: WatchlistItem): WatchlistMovieRow => ({
  id: movie.id,
  raw_json: { genres: [{ name: 'Drama' }], poster_path: movie.posterPath ?? null, runtime: 124 },
  release_date: movie.releaseDate,
  title: movie.title,
  tmdb_id: movie.tmdbId,
  updated_at: '2026-12-28T00:00:00Z',
});

/** Votes for a browser test, by the rules of the database functions (`docs/technical/data-model.md`). */
export function createE2EVotes(reader: CookieValueReader, userId: string): {
  repository: VoteRepository;
  save(response: { cookies: { set(...args: any[]): unknown } }): void;
} {
  const state = readState(reader);
  const before = JSON.stringify(state);
  const items = state ? readE2EWatchlistItemsForWatchlist(reader, state.listId) : [];

  const own = (listId = state?.listId) => {
    const me = state?.people.find((person) => person.userId === userId);

    if (!state || !me || listId !== state.listId) throw listNotFound();

    return { me, state };
  };
  const inVote = (voteId: string) => {
    const { me, state: { vote } } = own();
    const person = vote?.people.find(({ id }) => id === me.id);

    if (!vote || vote.id !== voteId || !person) throw voteOver();

    return { person, vote };
  };
  const haveAllFinished = (vote: NonNullable<E2EVotesState['vote']>) =>
    vote.people.every(({ finished }) => finished);

  const repository: VoteRepository = {
    async addMovies(voteId, movieIds) {
      const { vote } = inVote(voteId);

      if (!haveAllFinished(vote)) return false;

      vote.movieIds.push(...movieIds);
      vote.people.forEach((person) => { person.finished = false; });

      return true;
    },
    async end(voteId) {
      inVote(voteId);
      own().state.vote = null;
    },
    async finish(voteId) {
      const { person, vote } = inVote(voteId);

      if (vote.movieIds.some((id) => !person.answers[id])) {
        throw new VoteError('answers_missing', 'Answer every movie first.');
      }

      person.finished = true;
    },
    async listItems() {
      return items.map((item) => ({ added_at: item.addedAt, id: item.id, movie: toRow(item) }));
    },
    async listMovies(movieIds) {
      return items.map(toRow).filter(({ id }) => movieIds.includes(id));
    },
    async listPeople(listId) {
      return own(listId).state.people
        .map((person) => ({ id: person.id, isYou: person.userId === userId, name: person.name }));
    },
    async listPlaces() {
      return new Map();
    },
    async listWatchedMovieIds(_listId, memberIds) {
      return new Set(own().state.people.filter(({ id }) => memberIds.includes(id))
        .flatMap((person) => Object.keys(readE2EWatchedByUser(reader)[person.userId] ?? {}).map(Number)));
    },
    /** Every movie comes out at home 90 days after its release. */
    async lookUpAtHome(tmdbId) {
      const releaseDate = items.find(({ movie }) => movie.tmdbId === tmdbId)?.movie.releaseDate;

      return {
        firstHomeRelease: releaseDate ? addDays(releaseDate, 90) : null, isSold: false, isWatchable: false,
      };
    },
    async readPick(listId) {
      return own(listId).state.pick ?? null;
    },
    async readVote(listId) {
      const { me, state: { people, vote } } = own(listId);

      if (!vote) return null;

      const mine = vote.people.find(({ id }) => id === me.id);
      const everyoneFinished = haveAllFinished(vote);
      const count = (movieId: number, answer: VoteAnswer) =>
        vote.people.filter(({ answers }) => answers[movieId] === answer).length;

      return {
        everyoneFinished,
        id: vote.id,
        movies: mine ? vote.movieIds.map((movieId) => ({
          movieId,
          totals: everyoneFinished
            ? { fine: count(movieId, 'fine'), no: count(movieId, 'no'), yes: count(movieId, 'yes') } : null,
          yourAnswer: mine.answers[movieId] ?? null,
        })) : [],
        people: vote.people.map(({ finished, id }) => ({
          finished, id, isYou: id === me.id, name: people.find((person) => person.id === id)?.name ?? null,
        })),
        startedAt: vote.startedAt,
        youAreInIt: mine !== undefined,
      };
    },
    async saveAnswers(voteId, answers) {
      const { person, vote } = inVote(voteId);

      if (haveAllFinished(vote)) throw new VoteError('answers_closed', 'Everyone has finished.');

      Object.assign(person.answers, answers);
    },
    async setName(listId, name) {
      own(listId).me.name = name;
    },
    async setPick(listId, movieId) {
      const { me, state: current } = own(listId);
      current.pick = { movieId, pickedAt: new Date().toISOString(), pickedBy: me.id };
    },
    async start(listId, memberIds, movieIds) {
      const { me, state: current } = own(listId);

      if (current.vote) return false;

      current.pick = null;
      current.vote = {
        id: crypto.randomUUID(),
        movieIds,
        people: [me.id, ...memberIds].map((id) => ({ answers: {}, finished: false, id })),
        startedAt: new Date().toISOString(),
      };

      return true;
    },
  };

  return {
    repository,
    save(response) {
      const after = JSON.stringify(state);

      // Reads must not undo a change that was answered meanwhile.
      if (after !== before) {
        response.cookies.set(E2E_VOTES_COOKIE, after, createAccessTokenCookieOptions(E2E_COOKIE_MAX_AGE_SECONDS));
      }
    },
  };
}
