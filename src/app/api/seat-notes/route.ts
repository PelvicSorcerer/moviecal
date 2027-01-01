import type { NextRequest } from 'next/server';

import { getSeatNotes, postSeatNote } from '../../../lib/api/seat-notes';
import { withSeatNotesCookies } from '../../../lib/api/seat-notes-web';

/** The signed-in person's own best seats, for the website. */
export const GET = (request: NextRequest) => withSeatNotesCookies(request, getSeatNotes);
export const POST = (request: NextRequest) => withSeatNotesCookies(request, postSeatNote);
