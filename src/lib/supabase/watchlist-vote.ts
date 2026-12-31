import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import { getHomeViewing } from '../tmdb/client';
import { WatchlistDataError } from '../watchlist';
import { VoteError, listNotFound, tryAgain, voteOver } from '../watchlist-vote/errors';
import type { VoteRepository } from '../watchlist-vote/types';
import { loadTheaterFacts } from './area-checks';
import { retryWhenBusy } from './retry-busy';
import type { ServerSupabaseClient } from './server';
import { createSupabaseWatchlistRepository } from './watchlist';
import { assertWatchlistMovieRow } from './watchlist/items';

/** Ids per request, so a long list cannot outgrow the URL or the row limit. */
const MOVIE_ID_BATCH_SIZE = 200;

/** The refusals in `docs/technical/data-model.md`. Never logged: they are about votes. */
function toVoteError(error: PostgrestError, denied: () => Error): Error {
  switch (error.code) {
    case '42501':
      return denied();
    // What was sent has been checked, so a person or a movie went just now.
    case '22023':
    case '55P03':
    case '40P01':
      return tryAgain();
    case 'MC007':
      return voteOver();
    case 'MC008':
      return new VoteError('answers_closed', 'Everyone has finished, so answers can’t change.');
    case 'MC010':
      return new VoteError('answers_missing', 'Answer every movie first.');
    default:
      return new WatchlistDataError('Supabase request failed.');
  }
}

async function run<T>(
  query: () => PromiseLike<PostgrestSingleResponse<T>>,
  denied: () => Error = listNotFound,
): Promise<T> {
  const { data, error } = await retryWhenBusy(query);

  if (error) {
    throw toVoteError(error, denied);
  }

  return data;
}

/**
 * Everything about a vote goes through `userClient`, so the database decides what the
 * person may see. `adminClient` is for the list's movies, the list's own order and who
 * has watched them.
 */
export function createSupabaseVoteRepository(clients: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}): VoteRepository {
  const { adminClient, userClient } = clients;
  /** The vote was read just before, so being refused now means that it is gone. */
  const change = <T>(query: () => PromiseLike<PostgrestSingleResponse<T>>) => run(query, voteOver);

  return {
    async addMovies(voteId, movieIds) {
      const { error } = await retryWhenBusy(() => userClient.rpc('add_watchlist_vote_movies', {
        target_movie_ids: movieIds, target_vote_id: voteId,
      }));

      if (error && error.code !== 'MC009') {
        throw toVoteError(error, voteOver);
      }

      return !error;
    },

    async end(voteId) {
      await change(() => userClient.rpc('end_watchlist_vote', { target_vote_id: voteId }));
    },

    async finish(voteId) {
      await change(() => userClient.rpc('finish_watchlist_vote', { target_vote_id: voteId }));
    },

    async listItems(listId) {
      return createSupabaseWatchlistRepository(clients).listItemsForWatchlist(listId);
    },

    async listMovies(movieIds) {
      if (movieIds.length === 0) return [];

      const [rows, theaterFacts] = await Promise.all([
        run(() => adminClient.from('movies')
          .select('id, tmdb_id, title, release_date, raw_json, updated_at').in('id', movieIds)),
        loadTheaterFacts(clients),
      ]);

      return rows.map((row) => ({ ...assertWatchlistMovieRow(row), ...theaterFacts }));
    },

    async listPeople(listId) {
      const people = await run(() => userClient.rpc('shared_list_people', { target_watchlist_id: listId }));

      return people.map((person) => ({
        id: person.membership_id, isYou: person.is_you, name: person.display_name,
      }));
    },

    async listPlaces(listId) {
      const [everyones, items] = await Promise.all([
        run(() => userClient.rpc('read_everyones_list_order', { target_watchlist_id: listId })),
        run(() => adminClient.from('watchlist_items').select('id, movie_id, position')
          .eq('watchlist_id', listId).order('position', { nullsFirst: false })),
      ]);
      const order = everyones ? 'everyone' : 'list';
      // Counted from 1, because positions have gaps.
      const positions = new Map((
        everyones?.item_ids ?? items.flatMap(({ id, position }) => (position === null ? [] : [id]))
      ).map((itemId, index) => [itemId, index + 1]));

      return new Map(items.flatMap(({ id, movie_id: movieId }) => {
        const position = positions.get(id);

        return position ? [[movieId, { order, position }] as const] : [];
      }));
    },

    async listWatchedMovieIds(listId, memberIds, movieIds) {
      const members = await run(() => adminClient.from('watchlist_memberships').select('user_id')
        .eq('watchlist_id', listId).in('id', memberIds).not('accepted_at', 'is', null));
      const batches = Array.from(
        { length: Math.ceil(movieIds.length / MOVIE_ID_BATCH_SIZE) },
        (_, index) => movieIds.slice(index * MOVIE_ID_BATCH_SIZE, (index + 1) * MOVIE_ID_BATCH_SIZE),
      );
      const watched = await Promise.all(members.flatMap(({ user_id: userId }) => batches.map((batch) =>
        run(() => adminClient.from('watched_movies').select('movie_id')
          .eq('user_id', userId).in('movie_id', batch)))));

      return new Set(watched.flat().map((row) => row.movie_id));
    },

    lookUpAtHome: (tmdbId) => getHomeViewing(tmdbId),

    async readPick(listId) {
      const [pick] = await run(() =>
        userClient.rpc('read_watchlist_pick', { target_watchlist_id: listId }));

      return pick
        ? { movieId: pick.movie_id, pickedAt: pick.picked_at, pickedBy: pick.picked_by_membership_id }
        : null;
    },

    async readVote(listId) {
      const vote = await run(() =>
        userClient.rpc('read_watchlist_vote', { target_watchlist_id: listId }));

      return vote && {
        everyoneFinished: vote.everyone_finished,
        id: vote.id,
        movies: vote.movies.map((movie) => ({
          movieId: movie.movie_id, totals: movie.totals, yourAnswer: movie.your_answer,
        })),
        people: vote.people.map((person) => ({
          finished: person.finished,
          id: person.membership_id,
          isYou: person.is_you,
          name: person.display_name,
        })),
        startedAt: vote.started_at,
        youAreInIt: vote.you_are_in_it,
      };
    },

    async saveAnswers(voteId, answers) {
      await change(() => userClient.rpc('save_watchlist_vote_answers', {
        new_answers: answers, target_vote_id: voteId,
      }));
    },

    async setName(listId, name) {
      await run(() => userClient.rpc('set_watchlist_member_name', {
        member_name: name, target_watchlist_id: listId,
      }));
    },

    async setPick(listId, movieId) {
      await run(() => userClient.rpc('set_watchlist_pick', {
        target_movie_id: movieId, target_watchlist_id: listId,
      }));
    },

    async start(listId, memberIds, movieIds) {
      const [vote] = await run(() => userClient.rpc('start_watchlist_vote', {
        asked_membership_ids: memberIds, target_movie_ids: movieIds, target_watchlist_id: listId,
      }));

      return vote?.started ?? false;
    },
  };
}
