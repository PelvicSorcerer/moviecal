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

/** In order of name or number, so that 2 comes before 11. */
export const compareSeatText = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** "Rows F, G (best F)" */
export function describeRows({ bestRow, rows }: Pick<SeatNote, 'bestRow' | 'rows'>): string {
  const named = /^row/i.test(rows) ? rows : `${rows.length < 3 ? 'Row' : 'Rows'} ${rows}`;

  return bestRow ? `${named} (best ${bestRow})` : named;
}

/** Those with a layout first, since that is how to recognize an auditorium. */
export function listSeatNotesAt(theaters: TheaterSeatNotes[], theaterId: string): SeatNote[] {
  const notes = theaters.find(({ id }) => id === theaterId)?.notes ?? [];

  return [...notes.filter(({ layout }) => layout), ...notes.filter(({ layout }) => !layout)];
}

/** Only for the same auditorium of the same theater. */
export function findSeatNote(
  theaters: TheaterSeatNotes[], theaterId: string, auditorium: string | null,
): SeatNote | undefined {
  return auditorium === null ? undefined : theaters.find(({ id }) => id === theaterId)
    ?.notes.find((note) => isSameAuditorium(note.auditorium, auditorium));
}

/** The auditoriums among these that have no note, each once and tidied. */
export function listWithoutSeatNote(
  theaters: TheaterSeatNotes[], theaterId: string, auditoriums: Array<string | null>,
): string[] {
  const found: string[] = [];

  for (const auditorium of auditoriums.map((each) => tidyAuditorium(each ?? ''))) {
    if (
      auditorium && !findSeatNote(theaters, theaterId, auditorium)
      && !found.some((each) => isSameAuditorium(each, auditorium))
    ) found.push(auditorium);
  }

  return found.sort(compareSeatText);
}

/**
 * The theater with this name, for a movie plan, whose times don't say which theater they
 * are at otherwise. None when two have the name, because it could be either.
 */
export function findTheaterNamed(theaters: TheaterSeatNotes[], name: string): TheaterSeatNotes | null {
  const plain = (text: string) => text.trim().toLowerCase();
  const [theater, ...others] = theaters.filter((each) => plain(each.name) === plain(name));

  return theater && others.length === 0 ? theater : null;
}

/** With a note added, or put in the place of the one with its id. */
export function withSeatNote(
  theaters: TheaterSeatNotes[], { id, name }: Pick<TheaterSeatNotes, 'id' | 'name'>, note: SeatNote,
): TheaterSeatNotes[] {
  const theater = theaters.find((each) => each.id === id) ?? { id, name, notes: [] };
  const notes = [...theater.notes.filter((each) => each.id !== note.id), note]
    .sort((left, right) => compareSeatText(left.auditorium, right.auditorium));

  return [...theaters.filter((each) => each.id !== id), { ...theater, notes }]
    .sort((left, right) => compareSeatText(left.name, right.name) || compareSeatText(left.id, right.id));
}

export function withoutSeatNote(theaters: TheaterSeatNotes[], noteId: string): TheaterSeatNotes[] {
  return theaters
    .map((theater) => ({ ...theater, notes: theater.notes.filter(({ id }) => id !== noteId) }))
    .filter(({ notes }) => notes.length > 0);
}
