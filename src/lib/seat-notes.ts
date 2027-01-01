/**
 * What the website, the app's routes and the database agree on about a person's best
 * seats. Safe to use in the browser.
 */

/** The longest each part can be, in characters as the database counts them. */
export const SEAT_NOTE_LIMITS = {
  auditorium: 40, bestRow: 40, layout: 1000, rows: 100, theaterId: 100, theaterName: 120,
} as const;

/** How many notes a person can have. */
export const MAX_SEAT_NOTES = 200;

export interface SeatNote {
  id: string;
  /** Without the word "Auditorium", such as "11". */
  auditorium: string;
  /** What the seats look like, to recognize the auditorium on a ticket site's seat map. */
  layout: string | null;
  rows: string;
  bestRow: string | null;
}

export interface TheaterSeatNotes {
  /** As the showtimes answer gives it, such as "api-cinema-123". */
  id: string;
  name: string;
  notes: SeatNote[];
}

/**
 * An auditorium without the word "Auditorium" and extra spaces, so that "Auditorium 11"
 * is "11". Empty when nothing else is left.
 */
export function tidyAuditorium(value: string): string {
  return value
    // No lookbehind: older Safari can't read one.
    .replace(/(^|[^\p{L}])auditorium(?!\p{L})/giu, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whether two names are the same auditorium of one theater. Nothing is the same as an empty one. */
export function isSameAuditorium(left: string, right: string): boolean {
  const auditorium = tidyAuditorium(left).toLowerCase();

  return auditorium !== '' && auditorium === tidyAuditorium(right).toLowerCase();
}
