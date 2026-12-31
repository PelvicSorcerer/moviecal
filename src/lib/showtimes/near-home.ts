import type { NearHome, ShowtimesDates, TheaterStatus } from './shared';
import { isTitlePlaying, readTheaterStatus, simplifyTitle, type TheaterCheck } from './theater-status';

/** Without the ZIP codes of `nearby-theaters.ts`, because the browser can load this file. */

/** What one person's answers are read from. It holds no ZIP code. */
export interface NearbyTheaters {
  /** Null unless every area with a theater nearby has a check to go by. */
  complete: { checkedOn: string; showingsOn: string } | null;
  /** Each movie that plays nearby, with the day of the latest check that found it. */
  playing: ReadonlyMap<number, string>;
  /** Titles playing nearby without a TMDb id at the source, as `simplifyTitle` gives them. */
  unmatchedTitles: ReadonlySet<string>;
}

interface CheckedMovie {
  releaseDate: string | null;
  title: string;
  tmdbId: number;
}

/** "No" only when a check would have found the movie. Anything else that isn't "yes" is unknown. */
export function readNearHome(
  { releaseDate, theaterStatus, title, titleIsPlaying = false, tmdbId }: CheckedMovie & {
    theaterStatus: TheaterStatus;
    /** From `isTitlePlaying`. Then `unknown` can get a "no" like `playing`. */
    titleIsPlaying?: boolean;
  },
  nearby: NearbyTheaters | null | undefined,
): NearHome {
  const foundOn = nearby?.playing.get(tmdbId);

  if (foundOn) return { checkedOn: foundOn, status: 'yes' };

  const wouldHaveBeenFound = nearby?.complete
    && (theaterStatus === 'playing' || (theaterStatus === 'unknown' && titleIsPlaying))
    && releaseDate !== null && releaseDate <= nearby.complete.showingsOn
    && !nearby.unmatchedTitles.has(simplifyTitle(title));

  return wouldHaveBeenFound
    ? { checkedOn: nearby.complete!.checkedOn, status: 'no' }
    : { checkedOn: null, status: 'unknown' };
}

/**
 * Whether a movie that isn't found near home is over there, although it plays elsewhere:
 * it is out at home, or past the days it may have showtimes. A newer one may still come.
 */
export function hasLeftNearHome(
  { nearHome, releaseDate, showtimesDates }: {
    nearHome?: NearHome;
    releaseDate: string | null;
    showtimesDates?: ShowtimesDates;
  },
  firstHomeRelease: string | null,
  today: string,
): boolean {
  if (nearHome?.status !== 'no' || !releaseDate || releaseDate > today) return false;

  return !showtimesDates || today > showtimesDates.until
    || (firstHomeRelease !== null && firstHomeRelease <= today);
}

/** Where a movie stands with theaters in the US, and near the person's home. */
export function readTheaterStanding(
  movie: CheckedMovie,
  facts: { nearby_theaters?: NearbyTheaters | null; theater_check?: TheaterCheck | null },
): { nearHome: NearHome; theaterStatus: TheaterStatus } {
  const theaterStatus = readTheaterStatus(movie, facts.theater_check);

  const titleIsPlaying = isTitlePlaying(movie, facts.theater_check);

  return {
    nearHome: readNearHome({ ...movie, theaterStatus, titleIsPlaying }, facts.nearby_theaters),
    theaterStatus,
  };
}
