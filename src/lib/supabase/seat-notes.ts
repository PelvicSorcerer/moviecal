import type { SeatNote, TheaterSeatNotes } from '../seat-notes';
import type { ServerSupabaseClient } from './server';

/**
 * A person's best seats. Always pass the person's own client: row level security then
 * keeps everyone else's out of reach. The service role can't touch them.
 */

export type SeatNoteFields = Omit<SeatNote, 'id'>;

/** Why the database didn't save a note, when the person can do something about it. */
export type SeatNoteRefusal = 'duplicate' | 'full' | 'gone' | 'invalid' | 'no-account';

const COLUMNS = 'id, auditorium, layout, rows, best_row';

const REFUSALS: Partial<Record<string, SeatNoteRefusal>> = {
  23503: 'no-account',
  23505: 'duplicate',
  MC014: 'full',
  // Text that passed the server's own checks but that the database can't take, such as
  // one with a null character.
  '22P02': 'invalid',
  '22P05': 'invalid',
  23514: 'invalid',
};

/** Names only the database's error code: its message can hold the note. */
function failed(action: string, code: string): Error {
  return new Error(`Could not ${action} seat notes (${code}).`);
}

function refusalOf(code: string): SeatNoteRefusal {
  const refusal = REFUSALS[code];
  if (!refusal) throw failed('save', code);

  return refusal;
}

interface SeatNoteRow {
  auditorium: string;
  best_row: string | null;
  id: string;
  layout: string | null;
  rows: string;
}

const toNote = ({ auditorium, best_row, id, layout, rows }: SeatNoteRow): SeatNote => (
  { id, auditorium, layout, rows, bestRow: best_row }
);

const toColumns = ({ auditorium, bestRow, layout, rows }: SeatNoteFields) => (
  { auditorium, best_row: bestRow, layout, rows }
);

/** Numbers by size, so that 2 comes before 11. */
const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** All of them, by theater. */
export async function listSeatNotes(
  userClient: ServerSupabaseClient,
  userId: string,
): Promise<TheaterSeatNotes[]> {
  const { data, error } = await userClient.from('seat_notes')
    .select(`${COLUMNS}, theater_id, theater_name`).eq('user_id', userId).order('id');

  if (error) throw failed('read', error.code);

  const theaters = new Map<string, TheaterSeatNotes>();

  for (const row of data) {
    const theater = theaters.get(row.theater_id)
      ?? { id: row.theater_id, name: row.theater_name, notes: [] };
    theaters.set(row.theater_id, theater);
    theater.notes.push(toNote(row));
  }

  for (const { notes } of theaters.values()) {
    notes.sort((left, right) => compare(left.auditorium, right.auditorium));
  }

  return [...theaters.values()]
    .sort((left, right) => compare(left.name, right.name) || compare(left.id, right.id));
}

export async function addSeatNote(
  userClient: ServerSupabaseClient,
  userId: string,
  theater: { id: string; name: string },
  fields: SeatNoteFields,
): Promise<SeatNote | SeatNoteRefusal> {
  const { data, error } = await userClient.from('seat_notes').insert({
    ...toColumns(fields), theater_id: theater.id, theater_name: theater.name, user_id: userId,
  }).select(COLUMNS).single();

  return error ? refusalOf(error.code) : toNote(data);
}

/** Replaces all of a note but its theater. */
export async function changeSeatNote(
  userClient: ServerSupabaseClient,
  userId: string,
  noteId: string,
  fields: SeatNoteFields,
): Promise<SeatNote | SeatNoteRefusal> {
  const { data, error } = await userClient.from('seat_notes')
    .update(toColumns(fields)).eq('id', noteId).eq('user_id', userId).select(COLUMNS).maybeSingle();

  if (error) return refusalOf(error.code);

  return data ? toNote(data) : 'gone';
}

/** Safe to repeat. */
export async function removeSeatNote(
  userClient: ServerSupabaseClient,
  userId: string,
  noteId: string,
): Promise<void> {
  const { error } = await userClient.from('seat_notes').delete().eq('id', noteId).eq('user_id', userId);

  if (error) throw failed('remove', error.code);
}
