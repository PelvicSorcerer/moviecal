import { addDays } from '../showtimes/dates';
import { mayHaveShowtimes } from '../showtimes/theater-status';
import { readGenres, readRuntimeMinutes, type HomeViewing } from '../tmdb/client';
import { mapWatchlistMovieRow, type WatchlistMovieRow, type WatchlistRow } from '../watchlist';
import type { LookUpAtHome, MoviePlaces, OfferedMovie, VoteShowing } from './types';

export { rankMovies } from './ballot';

/** How many movies a vote offers at a time. */
export const MOVIES_AT_A_TIME = 8;

interface ListedMovie {
  addedAt: string;
  id: string;
  movie: ReturnType<typeof mapWatchlistMovieRow>;
}

/** How long a vote waits for all of its lookups together. */
export const LOOKUPS_TAKE_AT_MOST_MS = 4_000;
/** Preorders are for movies that came out lately. */
const PREORDER_DAYS = 365;

/**
 * Whether a movie that is out can be watched at home in the US, also while theaters
 * show it. Unless TMDb could be asked, it can when it has no showtimes ahead.
 */
function canBeWatchedAtHome(
  movie: ListedMovie['movie'], releaseDate: string, viewing: HomeViewing | null, today: string,
): boolean {
  if (!viewing) return !mayHaveShowtimes(movie, today);

  return viewing.isWatchable
    || (viewing.firstHomeRelease !== null && viewing.firstHomeRelease <= today)
    || (viewing.isSold && addDays(releaseDate, PREORDER_DAYS) <= today);
}

/**
 * The order movies are offered in: by their place in the order people made for the
 * list, then those without one, the longest on the list first.
 */
function compareForVote(places: MoviePlaces, left: ListedMovie, right: ListedMovie): number {
  const positionOf = ({ movie }: ListedMovie) =>
    places.get(movie.id)?.position ?? Number.MAX_SAFE_INTEGER;

  return positionOf(left) - positionOf(right)
    || Date.parse(left.addedAt) - Date.parse(right.addedAt)
    || left.id.localeCompare(right.id);
}

/** Keeps the movies that can be watched at home, asking about eight at a time until there are eight. */
async function keepThoseAtHome<T extends Pick<ListedMovie, 'movie'>>(
  listed: T[], lookUpAtHome: LookUpAtHome, today: string,
): Promise<T[]> {
  const kept: T[] = [];
  let isLate = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => { isLate = true; resolve(null); }, LOOKUPS_TAKE_AT_MOST_MS);
  });
  const ask = (tmdbId: number) =>
    (isLate ? null : Promise.race([lookUpAtHome(tmdbId).catch(() => null), late]));

  try {
    for (let at = 0; at < listed.length && kept.length < MOVIES_AT_A_TIME; at += MOVIES_AT_A_TIME) {
      const next = listed.slice(at, at + MOVIES_AT_A_TIME);
      const found = await Promise.all(next.map(({ movie }) => ask(movie.tmdbId)));

      kept.push(...next.filter(({ movie }, index) => movie.releaseDate !== null
        && canBeWatchedAtHome(movie, movie.releaseDate, found[index], today)));
    }
  } finally {
    clearTimeout(timer);
  }

  return kept.slice(0, MOVIES_AT_A_TIME);
}

/** What decides which of a list's movies a vote can offer, wherever people are watching. */
export interface MoviesToChooseFrom {
  items: WatchlistRow[];
  /** Offered before, also when they ran out since. */
  offeredItemIds?: ReadonlySet<string>;
  offeredTmdbIds: ReadonlySet<number>;
  places: MoviePlaces;
  /** Movies that anyone voting has watched. */
  watchedMovieIds: ReadonlySet<number>;
}

/** The movies not offered before that none of the people voting has watched, best first. */
export function listCandidates(
  { items, offeredItemIds, offeredTmdbIds, places, watchedMovieIds }: MoviesToChooseFrom,
): Array<ListedMovie & { row: WatchlistMovieRow }> {
  return items
    .flatMap(({ added_at: addedAt, id, movie: row }) =>
      (row ? [{ addedAt, id, movie: mapWatchlistMovieRow(row), row }] : []))
    .filter(({ id, movie }) => !watchedMovieIds.has(movie.id)
      && !offeredTmdbIds.has(movie.tmdbId) && !offeredItemIds?.has(id))
    .sort((left, right) => compareForVote(places, left, right));
}

/** The next movies for a vote at home, best first: out, and to be watched there. Empty when none are left. */
export async function chooseMovies(
  { lookUpAtHome, ...from }: MoviesToChooseFrom & { lookUpAtHome: LookUpAtHome },
): Promise<WatchlistMovieRow[]> {
  const today = new Date().toISOString().slice(0, 10);
  const candidates = listCandidates(from)
    .filter(({ movie }) => movie.releaseDate !== null && movie.releaseDate <= today);

  return (await keepThoseAtHome(candidates, lookUpAtHome, today)).map(({ row }) => row);
}

export const toOfferedMovie = (
  row: WatchlistMovieRow, places: MoviePlaces, showings?: VoteShowing[],
): OfferedMovie => ({
  genres: readGenres(row.raw_json),
  movie: mapWatchlistMovieRow(row),
  place: places.get(row.id) ?? null,
  runtimeMinutes: readRuntimeMinutes(row.raw_json),
  ...(showings && { showings }),
});
