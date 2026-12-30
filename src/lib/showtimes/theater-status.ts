import type { ShowtimesDates, TheaterStatus } from './shared';

/** The latest complete answer to which movies have showtimes ahead in US theaters. */
export interface TheaterCheck {
  /** ISO 8601 */
  checkedAt: string;
  playingTmdbIds: ReadonlySet<number>;
  /** Titles playing without a TMDb id at the source, as `simplifyTitle` gives them. */
  unmatchedTitles: ReadonlySet<string>;
}

interface CheckedMovie {
  releaseDate: string | null;
  title: string;
  tmdbId: number;
}

/** Two missed checks. After that, "playing" may be long over. */
const CHECK_IS_FRESH_MS = 8 * 24 * 60 * 60 * 1000;

/** Checks are due on Mondays and Thursdays (UTC). */
const CHECK_DAYS = [1, 4];

export function isFreshCheck(checkedAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(checkedAt) <= CHECK_IS_FRESH_MS;
}

/** Whether there has been no check since the latest day one was due. */
export function isTheaterCheckDue(check: Pick<TheaterCheck, 'checkedAt'> | null, now: Date): boolean {
  const due = new Date(now);
  due.setUTCHours(0, 0, 0, 0);

  while (!CHECK_DAYS.includes(due.getUTCDay())) {
    due.setUTCDate(due.getUTCDate() - 1);
  }

  return check === null || Date.parse(check.checkedAt) < due.getTime();
}

export function simplifyTitle(title: string): string {
  return title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Whether a movie with this title is playing, but the source doesn't say which one.
 * It is why such a movie is `unknown` once it is out.
 */
export function isTitlePlaying(
  { title }: Pick<CheckedMovie, 'title'>,
  check: TheaterCheck | null | undefined,
  now = new Date(),
): boolean {
  return check != null
    && isFreshCheck(check.checkedAt, now)
    && check.unmatchedTitles.has(simplifyTitle(title));
}

/**
 * Where a movie stands with US theaters. "Left" needs a check made after the
 * movie came out. It does not go stale, because movies rarely come back.
 */
export function readTheaterStatus(
  { releaseDate, title, tmdbId }: CheckedMovie,
  check: TheaterCheck | null | undefined,
  now = new Date(),
): TheaterStatus {
  const isFresh = check != null && isFreshCheck(check.checkedAt, now);
  const wasPlaying = check?.playingTmdbIds.has(tmdbId) ?? false;

  if (wasPlaying && isFresh) return 'playing';
  if (!releaseDate || releaseDate > now.toISOString().slice(0, 10)) return 'upcoming';

  const hasLeft = check != null
    && !wasPlaying
    && releaseDate <= check.checkedAt.slice(0, 10)
    && !check.unmatchedTitles.has(simplifyTitle(title));

  return hasLeft ? 'left' : 'unknown';
}

/** Whether to offer showtimes. The dates only decide while the status is unknown. */
export function mayHaveShowtimes(
  { showtimesDates, theaterStatus }: {
    showtimesDates?: ShowtimesDates | null;
    theaterStatus: TheaterStatus;
  },
  today: string,
): boolean {
  if (theaterStatus !== 'unknown') return theaterStatus === 'playing';

  return showtimesDates != null
    && today >= showtimesDates.from && today <= showtimesDates.until;
}
