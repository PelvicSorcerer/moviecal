import type { NextRequest } from 'next/server';

import { deleteSeatNote, putSeatNote, type SeatNotesOperation } from '../../../../lib/api/seat-notes';
import { withSeatNotesCookies } from '../../../../lib/api/seat-notes-web';
import { hasE2EAuthenticatedSession } from '../../../../lib/e2e/fixtures';
import { answerE2ESeatNotes } from '../../../../lib/e2e/seat-notes';

type Context = { params: Promise<{ noteId: string }> };

async function answer(
  request: NextRequest, { params }: Context, operation: (noteId: string) => SeatNotesOperation,
) {
  const { noteId } = await params;

  return hasE2EAuthenticatedSession(request.cookies)
    ? answerE2ESeatNotes(request, noteId)
    : withSeatNotesCookies(request, operation(noteId));
}

/** Replaces one of the caller's own notes, but not its theater. */
export const PUT = (request: NextRequest, context: Context) => answer(request, context, putSeatNote);
export const DELETE = (request: NextRequest, context: Context) => answer(request, context, deleteSeatNote);
