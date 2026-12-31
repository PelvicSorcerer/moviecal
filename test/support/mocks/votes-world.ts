import type { WatchlistVoteAnswer } from '../../../src/lib/supabase/database';
import type { HomeViewing } from '../../../src/lib/tmdb/client';
import type { WatchlistMovieRow } from '../../../src/lib/watchlist';
import { VoteError, listNotFound, voteOver } from '../../../src/lib/watchlist-vote/errors';
import type { VoteRepository } from '../../../src/lib/watchlist-vote';

export const LIST = '10000000-0000-4000-8000-00000000000a';
const VOTE = '20000000-0000-4000-8000-00000000000';

interface Person { answers: Record<number, WatchlistVoteAnswer>; finished: boolean; id: string }

/**
 * One shared list and its votes in memory, following the rules of the database
 * functions (`docs/technical/data-model.md`).
 */
export function createVotesWorld(movies: WatchlistMovieRow[]) {
  const members: Array<{ id: string; name: string | null; userId: string }> = [];
  const watched = new Map<string, number[]>();
  let onList = movies.map(({ id }) => id);
  let vote: { id: string; movieIds: number[]; people: Person[] } | null = null;
  let pick: { movieId: number; pickedAt: string; pickedBy: string } | null = null;
  let count = 0;
  /** What TMDb says by TMDb id. Without an answer, it can't be asked. */
  const atHome = new Map<number, HomeViewing>();
  const orders: { everyone: number[] | null; list: number[] } = { everyone: null, list: [] };

  function repositoryFor(userId: string): VoteRepository {
    const own = (listId = LIST) => {
      const member = members.find((other) => other.userId === userId);
      if (!member || listId !== LIST) throw listNotFound();
      return member;
    };
    const inVote = (voteId: string) => {
      const person = vote?.people.find(({ id }) => id === own().id);
      if (!vote || vote.id !== voteId || !person) throw voteOver();
      return { person, vote };
    };
    const everyoneFinished = () => vote!.people.every(({ finished }) => finished);

    return {
      async addMovies(voteId, movieIds) {
        const { vote: current } = inVote(voteId);
        if (!everyoneFinished()) return false;
        current.movieIds.push(...movieIds);
        for (const person of current.people) person.finished = false;
        return true;
      },
      async end(voteId) { inVote(voteId); vote = null; },
      async finish(voteId) {
        const { person, vote: current } = inVote(voteId);
        if (current.movieIds.some((id) => onList.includes(id) && !person.answers[id])) {
          throw new VoteError('answers_missing', 'Answer every movie first.');
        }
        person.finished = true;
      },
      async listItems() {
        return onList.map((id) => ({
          added_at: `2026-01-${String(id).padStart(2, '0')}T00:00:00Z`,
          id: `item-${id}`,
          movie: movies.find((movie) => movie.id === id)!,
        }));
      },
      async listMovies(movieIds) { return movies.filter(({ id }) => movieIds.includes(id)); },
      async listPeople(listId) {
        own(listId);
        return members.map((member) => ({
          id: member.id, isYou: member.userId === userId, name: member.name,
        }));
      },
      async listPlaces() {
        const order = orders.everyone ? 'everyone' : 'list';
        return new Map((orders.everyone ?? orders.list)
          .map((id, index) => [id, { order, position: index + 1 }] as const));
      },
      async listWatchedMovieIds(_listId, memberIds, movieIds) {
        return new Set(members.filter(({ id }) => memberIds.includes(id))
          .flatMap((member) => watched.get(member.userId) ?? [])
          .filter((id) => movieIds.includes(id)));
      },
      async lookUpAtHome(tmdbId) {
        const viewing = atHome.get(tmdbId);
        if (!viewing) throw new Error('TMDb is down.');
        return viewing;
      },
      async readPick(listId) { own(listId); return pick; },
      async readVote(listId) {
        const me = own(listId);
        const current = vote;
        if (!current) return null;
        const mine = current.people.find(({ id }) => id === me.id);
        const total = (movieId: number, answer: WatchlistVoteAnswer) =>
          current.people.filter(({ answers }) => answers[movieId] === answer).length;
        return {
          everyoneFinished: everyoneFinished(),
          id: current.id,
          movies: mine ? current.movieIds.filter((id) => onList.includes(id)).map((movieId) => ({
            movieId,
            totals: everyoneFinished()
              ? { fine: total(movieId, 'fine'), no: total(movieId, 'no'), yes: total(movieId, 'yes') }
              : null,
            yourAnswer: mine.answers[movieId] ?? null,
          })) : [],
          people: members.flatMap((member) => {
            const person = current.people.find(({ id }) => id === member.id);
            return person ? [{
              finished: person.finished, id: member.id, isYou: member.id === me.id, name: member.name,
            }] : [];
          }),
          startedAt: '2026-12-29T01:00:00+00:00',
          youAreInIt: mine !== undefined,
        };
      },
      async saveAnswers(voteId, answers) {
        const { person } = inVote(voteId);
        if (everyoneFinished()) throw new VoteError('answers_closed', 'Everyone has finished.');
        Object.assign(person.answers, answers);
      },
      async setName(listId, name) { own(listId).name = name; },
      async setPick(listId, movieId) {
        pick = { movieId, pickedAt: '2026-12-29T02:00:00+00:00', pickedBy: own(listId).id };
      },
      async start(listId, memberIds, movieIds) {
        const me = own(listId);
        if (vote) return false;
        pick = null;
        vote = {
          id: `${VOTE}${++count}`,
          movieIds,
          people: [me.id, ...memberIds].map((id) => ({ answers: {}, finished: false, id })),
        };
        return true;
      },
    };
  }

  return {
    atHome,
    idOf: (userId: string) => members.find((member) => member.userId === userId)!.id,
    join(userId: string, name: string | null) {
      members.push({ id: `30000000-0000-4000-8000-00000000000${members.length + 1}`, name, userId });
    },
    leave(userId: string) {
      const [gone] = members.splice(members.findIndex((member) => member.userId === userId), 1);
      if (vote) vote.people = vote.people.filter(({ id }) => id !== gone.id);
    },
    /** The list's own order and everyone's, best first. Lists start with neither. */
    orders,
    repositoryFor,
    takeOff(movieId: number) { onList = onList.filter((id) => id !== movieId); },
    watch(userId: string, ...movieIds: number[]) { watched.set(userId, movieIds); },
  };
}

export const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Out since 2020, unless told otherwise. */
export function votableMovie(id: number, releaseDate: string | null = '2020-05-14'): WatchlistMovieRow {
  return {
    id,
    raw_json: { genres: [{ name: 'Drama' }], poster_path: `/${id}.jpg`, runtime: 90 + id },
    release_date: releaseDate,
    title: `Movie ${id}`,
    tmdb_id: 600 + id,
    updated_at: '2026-12-28T00:00:00Z',
  };
}
