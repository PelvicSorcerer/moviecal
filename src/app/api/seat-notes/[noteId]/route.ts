import type { NextRequest } from 'next/server';

import { deleteSeatNote, putSeatNote } from '../../../../lib/api/seat-notes';
import { withSeatNotesCookies } from '../../../../lib/api/seat-notes-web';

type Context = { params: Promise<{ noteId: string }> };

/** Replaces one of the caller's own notes, but not its theater. */
export const PUT = async (request: NextRequest, { params }: Context) => (
  withSeatNotesCookies(request, putSeatNote((await params).noteId))
);

export const DELETE = async (request: NextRequest, { params }: Context) => (
  withSeatNotesCookies(request, deleteSeatNote((await params).noteId))
);
