/** The latest complete answer to which movies have showtimes ahead in US theaters. */
export interface TheaterCheck {
  /** ISO 8601 */
  checkedAt: string;
  playingTmdbIds: ReadonlySet<number>;
  /** Titles playing without a TMDb id at the source, as `simplifyTitle` gives them. */
  unmatchedTitles: ReadonlySet<string>;
}

/** Checks are due on Mondays and Thursdays (UTC). */
const CHECK_DAYS = [1, 4];

/** Whether there has been no check since the latest day one was due. */
export function isTheaterCheckDue(check: TheaterCheck | null, now: Date): boolean {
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
