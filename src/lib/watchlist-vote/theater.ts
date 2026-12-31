import { addDays } from '../showtimes/dates';
import { isCalendarDate, isZipCode, SHOWTIMES_CREDITS, type ShowtimesSourceId } from '../showtimes/shared';
import type { MovieStillPlaying } from '../showtimes/tonight';
import { readImdbId } from '../imdb';
import { readRuntimeMinutes } from '../tmdb/client';
import type { WatchlistMovieRow } from '../watchlist';
import { VoteError } from './errors';
import { listCandidates, MOVIES_AT_A_TIME, type MoviesToChooseFrom } from './movies';
import type {
  ShowtimesCredit, TheaterArea, VotePlace, VoteRepository, VoteShowing, VoteShowings,
} from './types';

/** How many searches of theaters a person can cause in a day (UTC). Kept answers don't count. */
export const THEATER_LOOKUPS_PER_PERSON_A_DAY = 5;
/** A whole evening at several theaters. Everyone voting reads them again every few seconds. */
const SHOWINGS_PER_MOVIE = 100;

const invalid = (message: string) => new VoteError('invalid_input', message);

/** Null for a vote at home, which is what a request that doesn't say means. */
export function readTheaterArea(
  { date, place = 'home', zip }: { date?: unknown; place?: unknown; zip?: unknown },
): TheaterArea | null {
  if (place !== 'home' && place !== ('theater' satisfies VotePlace)) {
    throw invalid('Say whether you are watching at home or at a theater.');
  }

  if (place === 'home') return null;

  if (typeof zip !== 'string' || !isZipCode(zip)) throw invalid('Enter a five-digit ZIP code.');

  const today = new Date().toISOString().slice(0, 10);

  // No calendar is more than a day away from UTC's.
  if (
    typeof date !== 'string' || !isCalendarDate(date)
    || date < addDays(today, -1) || date > addDays(today, 1)
  ) {
    throw invalid('A theater vote is for today.');
  }

  return { date, zip };
}

const cut = (text: string, length: number) =>
  Array.from(text.trim().replace(/\s+/g, ' ')).slice(0, length).join('').trim();

/** Within what the database takes. The nearest theaters come first, so a cut leaves out the farthest. */
function toVoteShowings({ theaters }: MovieStillPlaying): VoteShowing[] {
  return theaters.flatMap((theater) => theater.showings.map((showing): VoteShowing => {
    const link = showing.bookingUrl ?? theater.ticketsUrl;

    return {
      bookingUrl: link?.startsWith('https://') && link.length <= 2000 ? link : null,
      city: cut(theater.city ?? '', 80) || null,
      distanceMiles: theater.distanceMiles,
      format: cut(showing.format ?? '', 80) || null,
      source: theater.source,
      startsAt: showing.startsAt,
      startsAtMoment: showing.startsAtMoment,
      theaterName: cut(theater.name, 120) || 'Theater',
    };
  }))
    .slice(0, SHOWINGS_PER_MOVIE)
    .sort((a, b) => a.startsAtMoment.localeCompare(b.startsAtMoment));
}

export const creditsFor = (showings: VoteShowing[]): ShowtimesCredit[] =>
  [...new Set(showings.map(({ source }) => source))]
    .flatMap((source) => SHOWTIMES_CREDITS[source as ShowtimesSourceId] ?? []);

/**
 * The next movies for a vote at a theater, best first, with their showings. Refuses
 * when none plays, and when that can't be checked: a movie is never offered unchecked.
 */
export async function chooseMoviesAtTheater(
  from: MoviesToChooseFrom, area: TheaterArea, repository: Pick<VoteRepository, 'findPlaying'>,
): Promise<{ movies: WatchlistMovieRow[]; showings: VoteShowings }> {
  const candidates = listCandidates(from);

  // The caller refuses with `no_movies`.
  if (candidates.length === 0) return { movies: [], showings: new Map() };

  const answer = await repository.findPlaying(area, candidates.map(({ movie, row }) => ({
    imdbId: readImdbId((row.raw_json as { imdb_id?: unknown } | null)?.imdb_id),
    releaseDate: row.release_date,
    runtime: readRuntimeMinutes(row.raw_json) ?? undefined,
    theaterStatus: movie.theaterStatus,
    title: row.title,
    tmdbId: movie.tmdbId,
  })));

  switch (answer.status) {
    case 'found':
      break;
    case 'unknown-zip':
      throw new VoteError('unknown_zip', 'We don’t know that ZIP code. Try another one nearby.');
    case 'too-many-lookups':
      throw new VoteError(
        'too_many_lookups',
        `You’ve searched theaters ${THEATER_LOOKUPS_PER_PERSON_A_DAY} times today, which is the most for one day.`,
        `${addDays(new Date().toISOString().slice(0, 10), 1)}T00:00:00.000Z`,
      );
    case 'limit-reached':
      throw new VoteError(
        'showtimes_limit_reached', 'This week’s showtimes searches are used up.', answer.resetsAt,
      );
    case 'busy':
      throw new VoteError('showtimes_busy', 'Showtimes are busy right now. Try again in a few minutes.');
    default:
      throw new VoteError('showtimes_unavailable', 'Showtimes can’t be checked right now. Try again later.');
  }

  const playing = answer.movies.slice(0, MOVIES_AT_A_TIME).flatMap((found) => {
    const row = candidates.find(({ movie }) => movie.tmdbId === found.tmdbId)?.row;

    return row ? [{ row, showings: toVoteShowings(found) }] : [];
  });

  if (playing.length === 0) {
    const isMore = from.offeredTmdbIds.size > 0 || (from.offeredItemIds?.size ?? 0) > 0;

    throw new VoteError('nothing_playing', isMore
      ? 'Nothing else on this list still plays tonight near that ZIP code.'
      : 'Nothing on this list still plays tonight near that ZIP code.');
  }

  return {
    movies: playing.map(({ row }) => row),
    showings: new Map(playing.map(({ row, showings }) => [row.id, showings])),
  };
}
