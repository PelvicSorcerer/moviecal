import { deleteSeatNote, putSeatNote, withSeatNotesBearer } from '../../../../../lib/api/seat-notes';

type Context = { params: Promise<{ noteId: string }> };

/** Replaces one of the caller's own notes, but not its theater. */
export const PUT = async (request: Request, { params }: Context) => (
  withSeatNotesBearer(request, putSeatNote((await params).noteId))
);

export const DELETE = async (request: Request, { params }: Context) => (
  withSeatNotesBearer(request, deleteSeatNote((await params).noteId))
);
