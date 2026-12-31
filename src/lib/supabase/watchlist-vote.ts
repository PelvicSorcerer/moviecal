import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js';

import { findStillPlaying } from '../showtimes/tonight';
import { getHomeViewing } from '../tmdb/client';
import { toUtcIsoString, WatchlistDataError } from '../watchlist';
import { VoteError, listNotFound, tryAgain, voteOver } from '../watchlist-vote/errors';
import { THEATER_LOOKUPS_PER_PERSON_A_DAY } from '../watchlist-vote/theater';
import type { VoteRepository, VoteShowing, VoteShowings } from '../watchlist-vote/types';
import { claimVoteTheaterLookup, loadTheaterFacts } from './area-checks';
import type { WatchlistVoteMovieShowings, WatchlistVoteShowing } from './database';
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
    case 'MC013':
      return new VoteError('movie_ran_out', 'That movie’s last showing has started. Pick another one.');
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

const toStoredShowings = (showings: VoteShowings): WatchlistVoteMovieShowings =>
  Object.fromEntries([...showings].map(([movieId, all]) => [movieId, all.map((showing) => ({
    booking_url: showing.bookingUrl,
    city: showing.city,
    distance_miles: showing.distanceMiles,
    format: showing.format,
    source: showing.source,
    starts_at: showing.startsAtMoment,
    starts_at_local: showing.startsAt,
    theater_name: showing.theaterName,
  }))]));

const fromStoredShowing = (showing: WatchlistVoteShowing): VoteShowing => ({
  bookingUrl: showing.booking_url,
  city: showing.city,
  distanceMiles: showing.distance_miles,
  format: showing.format,
  source: showing.source,
  startsAt: showing.starts_at_local,
  startsAtMoment: toUtcIsoString(showing.starts_at),
  theaterName: showing.theater_name,
});

/**
 * Everything about a vote goes through `userClient`, so the database decides what the
 * person may see. `adminClient` is for the list's movies, the list's own order and who
 * has watched them. `userId` is whoever `userClient` is signed in as.
 */
export function createSupabaseVoteRepository(clients: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
  userId: string;
}): VoteRepository {
  const { adminClient, userClient, userId } = clients;
  /** The vote was read just before, so being refused now means that it is gone. */
  const change = <T>(query: () => PromiseLike<PostgrestSingleResponse<T>>) => run(query, voteOver);

  return {
    async addMovies(voteId, movieIds, showings) {
      const { error } = await retryWhenBusy(() => userClient.rpc('add_watchlist_vote_movies', {
        target_movie_ids: movieIds,
        target_vote_id: voteId,
        ...(showings && { movie_showings: toStoredShowings(showings) }),
      }));

      if (error && error.code !== 'MC009') {
        throw toVoteError(error, voteOver);
      }

      return !error;
    },

    async end(voteId) {
      await change(() => userClient.rpc('end_watchlist_vote', { target_vote_id: voteId }));
    },

    findPlaying: (area, movies) => findStillPlaying(adminClient, {
      ...area,
      mayStart: () => claimVoteTheaterLookup(adminClient, userId, THEATER_LOOKUPS_PER_PERSON_A_DAY),
      movies,
    }),

    async finish(voteId) {
      await change(() => userClient.rpc('finish_watchlist_vote', { target_vote_id: voteId }));
    },

    async isUnderWay(listId) {
      // Starts nothing: the database looks for a vote under way first, and then refuses
      // a theater without a ZIP code.
      const { error } = await retryWhenBusy(() => userClient.rpc('start_watchlist_vote', {
        asked_membership_ids: [], target_movie_ids: [], target_watchlist_id: listId, vote_place: 'theater',
      }));

      if (error && error.code !== '22023') {
        throw toVoteError(error, listNotFound);
      }

      return !error;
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

    async listOfferedItemIds(voteId) {
      // By name: the server may not read a vote's ZIP code or showings.
      const vote = await run(() =>
        adminClient.from('watchlist_votes').select('item_ids').eq('id', voteId).maybeSingle());

      return new Set(vote?.item_ids);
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
          movieId: movie.movie_id,
          totals: movie.totals,
          yourAnswer: movie.your_answer,
          ...(movie.showings && { showings: movie.showings.map(fromStoredShowing) }),
        })),
        people: vote.people.map((person) => ({
          finished: person.finished,
          id: person.membership_id,
          isYou: person.is_you,
          name: person.display_name,
        })),
        place: vote.place ?? 'home',
        startedAt: vote.started_at,
        theater: vote.zip !== undefined && vote.day !== undefined
          ? { date: vote.day, ranOut: vote.ran_out ?? 0, zip: vote.zip } : null,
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

    async start(listId, memberIds, movieIds, theater) {
      const [vote] = await run(() => userClient.rpc('start_watchlist_vote', {
        asked_membership_ids: memberIds,
        target_movie_ids: movieIds,
        target_watchlist_id: listId,
        ...(theater && {
          movie_showings: toStoredShowings(theater.showings),
          near_zip: theater.zip,
          vote_day: theater.date,
          vote_place: 'theater' as const,
        }),
      }));

      return vote?.started ?? false;
    },
  };
}
