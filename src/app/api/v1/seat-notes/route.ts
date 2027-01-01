import { getSeatNotes, postSeatNote, withSeatNotesBearer } from '../../../../lib/api/seat-notes';

/** The caller's own best seats. Bearer-only: never reads cookies. */
export const GET = (request: Request) => withSeatNotesBearer(request, getSeatNotes);
export const POST = (request: Request) => withSeatNotesBearer(request, postSeatNote);
