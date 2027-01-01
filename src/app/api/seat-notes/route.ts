import type { NextRequest } from 'next/server';

import { getSeatNotes, postSeatNote, type SeatNotesOperation } from '../../../lib/api/seat-notes';
import { withSeatNotesCookies } from '../../../lib/api/seat-notes-web';
import { hasE2EAuthenticatedSession } from '../../../lib/e2e/fixtures';
import { answerE2ESeatNotes } from '../../../lib/e2e/seat-notes';

const answer = (request: NextRequest, operation: SeatNotesOperation) => (
  hasE2EAuthenticatedSession(request.cookies)
    ? answerE2ESeatNotes(request)
    : withSeatNotesCookies(request, operation)
);

/** The signed-in person's own best seats, for the website. */
export const GET = (request: NextRequest) => answer(request, getSeatNotes);
export const POST = (request: NextRequest) => answer(request, postSeatNote);
