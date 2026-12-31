import { createAccessTokenCookieOptions, type CookieValueReader } from '../auth/cookies';
import { addDays } from '../showtimes/dates';
import type { TonightAnswer } from '../showtimes/tonight';
import type { WatchlistItem, WatchlistMovieRow } from '../watchlist';
import type { TheaterArea, VoteAnswer, VoteRepository, VoteShowing } from '../watchlist-vote';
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
    /** Movies whose last showing has started. A test says so: no clock decides it here. */
    ranOutMovieIds?: number[];
    startedAt: string;
    /** Left out of a vote for home. */
    theater?: TheaterArea;
  } | null;
}

/** ZIP codes that a test can start a theater vote with to be refused. Near any other, every movie plays. */
export const E2E_THEATER_REFUSALS: Record<string, TonightAnswer> = {
  '00000': { lookups: 0, status: 'unknown-zip' },
  '00001': { lookups: 1, movies: [], notChecked: [], status: 'found' },
  '00002': { lookups: 1, resetsAt: '2027-01-04T00:00:00.000Z', status: 'limit-reached' },
  '00003': { lookups: 1, status: 'unavailable' },
  '00004': { lookups: 0, status: 'too-many-lookups' },
  '00005': { lookups: 1, status: 'busy' },
};

/** What each movie has near any ZIP code: 7:00 PM and 9:45 PM in Chicago. */
const showingsOn = (date: string): VoteShowing[] => [
  { moment: `${addDays(date, 1)}T01:00:00.000Z`, time: '19:00' },
  { moment: `${addDays(date, 1)}T03:45:00.000Z`, time: '21:45' },
].map(({ moment, time }) => ({
  bookingUrl: 'https://go.api-cinema.com/c/test',
  city: 'Test Town',
  distanceMiles: 4.1,
  format: null,
  source: 'api-cinema',
  startsAt: `${date}T${time}`,
  startsAtMoment: moment,
  theaterName: 'Malco Test Cinema Grill',
}));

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
  const isLeft = (vote: NonNullable<E2EVotesState['vote']>, movieId: number) =>
    !vote.ranOutMovieIds?.includes(movieId);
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
    async findPlaying({ date, zip }, movies) {
      return E2E_THEATER_REFUSALS[zip] ?? {
        lookups: 0,
        movies: movies.map(({ tmdbId }) => ({
          theaters: [{
            city: 'Test Town',
            distanceMiles: 4.1,
            id: 'api-cinema-1',
            name: 'Malco Test Cinema Grill',
            showings: showingsOn(date).map(({ bookingUrl, startsAt, startsAtMoment }) => (
              { bookingUrl, format: null, id: startsAt, soldOut: false, startsAt, startsAtMoment }
            )),
            source: 'api-cinema' as const,
          }],
          tmdbId,
        })),
        notChecked: [],
        status: 'found',
      };
    },
    async finish(voteId) {
      const { person, vote } = inVote(voteId);

      if (vote.movieIds.some((id) => isLeft(vote, id) && !person.answers[id])) {
        throw new VoteError('answers_missing', 'Answer every movie first.');
      }

      person.finished = true;
    },
    async isUnderWay(listId) {
      const { vote } = own(listId).state;

      return !!vote && vote.movieIds.some((id) => isLeft(vote, id));
    },
    async listItems() {
      return items.map((item) => ({ added_at: item.addedAt, id: item.id, movie: toRow(item) }));
    },
    async listMovies(movieIds) {
      return items.map(toRow).filter(({ id }) => movieIds.includes(id));
    },
    async listOfferedItemIds(voteId) {
      const { vote } = inVote(voteId);

      return new Set(items.filter(({ movie }) => vote.movieIds.includes(movie.id)).map(({ id }) => id));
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
        movies: mine ? vote.movieIds.filter((id) => isLeft(vote, id)).map((movieId) => ({
          movieId,
          ...(vote.theater && { showings: showingsOn(vote.theater.date) }),
          totals: everyoneFinished
            ? { fine: count(movieId, 'fine'), no: count(movieId, 'no'), yes: count(movieId, 'yes') } : null,
          yourAnswer: mine.answers[movieId] ?? null,
        })) : [],
        people: vote.people.map(({ finished, id }) => ({
          finished, id, isYou: id === me.id, name: people.find((person) => person.id === id)?.name ?? null,
        })),
        place: vote.theater ? 'theater' : 'home',
        startedAt: vote.startedAt,
        theater: mine && vote.theater
          ? { ...vote.theater, ranOut: vote.ranOutMovieIds?.length ?? 0 } : null,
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

      if (current.vote && !isLeft(current.vote, movieId)) {
        throw new VoteError('movie_ran_out', 'That movie’s last showing has started. Pick another one.');
      }

      current.pick = { movieId, pickedAt: new Date().toISOString(), pickedBy: me.id };
    },
    async start(listId, memberIds, movieIds, theater) {
      const { me, state: current } = own(listId);

      if (current.vote && await repository.isUnderWay(listId)) return false;

      current.pick = null;
      current.vote = {
        id: crypto.randomUUID(),
        movieIds,
        people: [me.id, ...memberIds].map((id) => ({ answers: {}, finished: false, id })),
        startedAt: new Date().toISOString(),
        ...(theater && { theater: { date: theater.date, zip: theater.zip } }),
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
