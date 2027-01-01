import { NextResponse } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { readId } from '../friends/read-id';
import { MAX_SEAT_NOTES, SEAT_NOTE_LIMITS, tidyAuditorium, type SeatNote } from '../seat-notes';
import {
  addSeatNote,
  changeSeatNote,
  listSeatNotes,
  removeSeatNote,
  type SeatNoteFields,
  type SeatNoteRefusal,
} from '../supabase/seat-notes';
import type { ServerSupabaseClient } from '../supabase/server';
import { readBodyFields } from './friends';
import { apiError } from './response';

/**
 * The best seats a person wrote down, for the app and the website. A note, its theater
 * and its auditorium are never logged.
 */

/** Who a request comes from. */
export interface SeatNotesCaller {
  /** Signed in as them, and made only when the database is needed. */
  createUserClient: () => ServerSupabaseClient;
  userId: string;
}

export type SeatNotesOperation = (caller: SeatNotesCaller, request: Request) => Promise<NextResponse>;

export async function answerSeatNotesRequest(
  caller: SeatNotesCaller,
  request: Request,
  operation: SeatNotesOperation,
): Promise<NextResponse> {
  try {
    return await operation(caller, request);
  } catch {
    // Not the error, in case it holds what must not be logged.
    console.error('Could not answer a request about seat notes.');

    return apiError('Internal server error.', 500);
  }
}

/** Runs an operation for the person the bearer token belongs to. Never reads cookies. */
export async function withSeatNotesBearer(
  request: Request,
  operation: SeatNotesOperation,
): Promise<NextResponse> {
  let identity: Awaited<ReturnType<typeof resolveBearerIdentity>>;

  try {
    identity = await resolveBearerIdentity(request);
  } catch {
    console.error('Could not check who a request about seat notes comes from.');

    return apiError('Internal server error.', 500);
  }

  if (!identity) return apiError('Unauthorized.', 401);

  const { user, userClient } = identity;

  return answerSeatNotesRequest({ createUserClient: () => userClient, userId: user.id }, request, operation);
}

/** A message for the person about what they sent. */
class FieldProblem extends Error {}

const isTooLong = (text: string, limit: number) => [...text].length > limit;

/** Empty when it is missing. */
function readText(value: unknown, name: string, limit: number, tidy = (text: string) => text.trim()): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new FieldProblem(`${name} must be text.`);

  const text = tidy(value);
  if (isTooLong(text, limit)) throw new FieldProblem(`${name} can have at most ${limit} characters.`);

  return text;
}

function needText(missing: string, ...field: Parameters<typeof readText>): string {
  const text = readText(...field);
  if (!text) throw new FieldProblem(missing);

  return text;
}

function readTheater({ theaterId, theaterName }: Record<string, unknown>): { id: string; name: string } {
  const missing = 'Choose a theater.';
  const id = needText(missing, theaterId, 'The theater’s id', SEAT_NOTE_LIMITS.theaterId);
  if (/\s/.test(id)) throw new FieldProblem(missing);

  return { id, name: needText(missing, theaterName, 'The theater’s name', SEAT_NOTE_LIMITS.theaterName) };
}

function readFields({ auditorium, bestRow, layout, rows }: Record<string, unknown>): SeatNoteFields {
  return {
    auditorium: needText(
      'Enter the auditorium.', auditorium, 'The auditorium', SEAT_NOTE_LIMITS.auditorium, tidyAuditorium,
    ),
    bestRow: readText(bestRow, 'The best row', SEAT_NOTE_LIMITS.bestRow) || null,
    layout: readText(layout, 'The seat layout', SEAT_NOTE_LIMITS.layout) || null,
    rows: needText('Enter the rows to buy in.', rows, 'The rows', SEAT_NOTE_LIMITS.rows),
  };
}

const noSuchNote = () => apiError('This note isn’t there anymore.', 404);

const REFUSAL_ANSWERS: Record<SeatNoteRefusal, () => NextResponse> = {
  duplicate: () => apiError(
    'You already have a note for this auditorium. Change that one instead.', 409, 'duplicate_seat_note',
  ),
  full: () => apiError(
    `You can save up to ${MAX_SEAT_NOTES} auditoriums. Remove one to add another.`, 409, 'too_many_seat_notes',
  ),
  gone: noSuchNote,
  invalid: () => apiError('This note has characters that can’t be saved.', 400),
  'no-account': () => apiError('Unauthorized.', 401),
};

/** Reads what was sent with `read`, then saves it. */
async function save<Sent>(
  request: Request,
  read: (body: Record<string, unknown>) => Sent,
  store: (sent: Sent) => Promise<SeatNote | SeatNoteRefusal>,
  status: number,
): Promise<NextResponse> {
  let sent: Sent;

  try {
    sent = read(await readBodyFields(request));
  } catch (error) {
    if (error instanceof FieldProblem) return apiError(error.message, 400);
    throw error;
  }

  const saved = await store(sent);

  return typeof saved === 'string' ? REFUSAL_ANSWERS[saved]() : NextResponse.json({ note: saved }, { status });
}

/** All of the caller's notes at once, so that a screen with many theaters asks once. */
export const getSeatNotes: SeatNotesOperation = async ({ createUserClient, userId }) => (
  NextResponse.json({ theaters: await listSeatNotes(createUserClient(), userId) })
);

export const postSeatNote: SeatNotesOperation = async ({ createUserClient, userId }, request) => save(
  request,
  (body) => ({ fields: readFields(body), theater: readTheater(body) }),
  ({ fields, theater }) => addSeatNote(createUserClient(), userId, theater, fields),
  201,
);

export const putSeatNote = (noteId: string): SeatNotesOperation => async (
  { createUserClient, userId }, request,
) => {
  const id = readId(noteId);
  if (!id) return noSuchNote();

  return save(request, readFields, (fields) => changeSeatNote(createUserClient(), userId, id, fields), 200);
};

export const deleteSeatNote = (noteId: string): SeatNotesOperation => async ({ createUserClient, userId }) => {
  const id = readId(noteId);
  if (!id) return noSuchNote();

  await removeSeatNote(createUserClient(), userId, id);

  return new NextResponse(null, { status: 204 });
};
