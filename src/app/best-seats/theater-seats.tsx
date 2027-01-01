'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { describeRows, listSeatNotesAt, listWithoutSeatNote, type SeatNote } from '../../lib/seat-notes';
import { Question } from '../friends/circle/disclosure';
import { Alert, Button, cx } from '../ui';
import { SeatNoteForm } from './seat-note-form';
import type { BestSeats, SeatNoteDraft, SeatTheater } from './use-best-seats';

/** Says when the notes couldn't be read. Keep it on screen, so that the message is read out. */
export function BestSeatsProblem({ bestSeats: { error, isLoading, load } }: { bestSeats: BestSeats }) {
  return (
    <div className={error ? 'flex flex-wrap items-center gap-x-2' : 'sr-only'}>
      <p role="status" className="font-medium text-ink">{error}</p>
      {error ? (
        <Button variant="quiet" aria-disabled={isLoading} onClick={() => { if (!isLoading) void load(); }}>
          {isLoading ? 'Trying again…' : 'Try again'}{' '}<span className="sr-only">to load your best seats</span>
        </Button>
      ) : null}
    </div>
  );
}

/** With the layout on top, to compare with the seat map on a ticket site. */
function SeatNoteText({ note }: { note: SeatNote }) {
  const auditorium = `Auditorium ${note.auditorium}`;
  const rows = <p className="font-semibold text-ink">{describeRows(note)}</p>;

  return (
    <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
      {note.layout ? (
        <><p className="whitespace-pre-line text-ink">{note.layout}</p>{rows}<p>{auditorium}</p></>
      ) : (
        <><p className="text-ink">{auditorium}</p>{rows}</>
      )}
    </div>
  );
}

type Open =
  | { kind: 'add'; auditorium: string }
  | { kind: 'change' | 'delete'; note: SeatNote };

/** The best seats of one theater: reading, adding, changing and deleting them. */
export function TheaterSeats({ bestSeats, playing = [], theater }: {
  bestSeats: BestSeats;
  /** The auditoriums in the showtimes this was opened from. */
  playing?: Array<string | null>;
  theater: SeatTheater;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const notes = listSeatNotesAt(bestSeats.theaters, theater.id);
  const others = listWithoutSeatNote(bestSeats.theaters, theater.id, playing);
  const [wanted, setWanted] = useState<Open | null>(null);
  // Not for a note that is gone meanwhile.
  const open = wanted && (wanted.kind === 'add' || notes.some(({ id }) => id === wanted.note.id)) ? wanted : null;
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  /** Changes when what had the focus went away. The note's id, or empty. */
  const [focus, setFocus] = useState<{ noteId: string } | null>(null);

  useEffect(() => {
    if (!focus) return;
    const buttons = [...ref.current?.querySelectorAll<HTMLButtonElement>('button[data-note]') ?? []];
    (buttons.find(({ dataset }) => dataset.note === focus.noteId)
      ?? buttons.find(({ dataset }) => dataset.note === ''))?.focus();
  }, [focus]);

  function show(next: Open) {
    setNotice('');
    setProblem(null);
    setWanted(next);
  }

  function close(done = '') {
    setNotice(done);
    setProblem(null);
    setWanted(null);
    setFocus({ noteId: open && open.kind !== 'add' ? open.note.id : '' });
  }

  async function send(request: Promise<string | null>, done: string) {
    setIsBusy(true);
    setProblem(null);
    const reason = await request;
    setIsBusy(false);
    if (!reason) {
      close(done);
      return;
    }
    setProblem(reason);
    // For when the note was gone already, and the form with it.
    setFocus({ noteId: '' });
  }

  const form = (note?: SeatNote, auditorium?: string) => (
    <SeatNoteForm
      auditorium={auditorium}
      isBusy={isBusy}
      note={note}
      onCancel={() => close()}
      onSave={(draft: SeatNoteDraft) => void send(bestSeats.save(draft, theater, note), 'Best seats saved.')}
      problem={problem}
      theaterName={theater.name}
    />
  );

  if (!bestSeats.isLoaded) {
    return bestSeats.error ? null : <p role="status">Loading your best seats…</p>;
  }

  return (
    <div ref={ref} className="flex flex-col gap-2 text-sm text-muted">
      {notes.length > 0 ? (
        <ul className="divide-y divide-line">
          {notes.map((note) => (
            <li key={note.id}>
              {open?.kind === 'change' && open.note.id === note.id ? form(note) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                  <SeatNoteText note={note} />
                  {open ? null : (
                    <div className="-mx-4 flex">
                      <Button variant="quiet" data-note={note.id} onClick={() => show({ kind: 'change', note })}>
                        Change{' '}<span className="sr-only">auditorium {note.auditorium} at {theater.name}</span>
                      </Button>
                      <Button variant="quiet" onClick={() => show({ kind: 'delete', note })}>
                        Delete{' '}<span className="sr-only">auditorium {note.auditorium} at {theater.name}</span>
                      </Button>
                    </div>
                  )}
                  {open?.kind === 'delete' && open.note.id === note.id ? (
                    <div className="basis-full">
                      <Question
                        title="Delete these best seats?"
                        message={`This deletes what you saved for auditorium ${note.auditorium}. It can’t be undone.`}
                        confirmLabel="Yes, delete them"
                        busyLabel="Deleting…"
                        isBusy={isBusy}
                        onCancel={() => close()}
                        onConfirm={() => void send(bestSeats.remove(note), 'Best seats deleted.')}
                      />
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <p>No best seats saved here yet.</p>}

      {open?.kind === 'add' ? form(undefined, open.auditorium) : null}
      {problem && (!open || open.kind === 'delete') ? <Alert tone="error">{problem}</Alert> : null}
      <p role="status" className={notice ? undefined : 'sr-only'}>{notice}</p>

      {open ? null : (
        <div className="flex flex-wrap gap-2">
          <Button data-note="" onClick={() => show({ kind: 'add', auditorium: '' })}>
            Add an auditorium{' '}<span className="sr-only">at {theater.name}</span>
          </Button>
          {others.map((auditorium) => (
            <Button key={auditorium} variant="quiet" onClick={() => show({ kind: 'add', auditorium })}>
              Add auditorium {auditorium}{' '}<span className="sr-only">at {theater.name}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Opens one theater's best seats under it. Not there when they couldn't be read. */
export function BestSeatsButton({ bestSeats, className, playing, theater }: {
  bestSeats: BestSeats;
  className?: string;
  playing?: Array<string | null>;
  theater: SeatTheater;
}) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const count = listSeatNotesAt(bestSeats.theaters, theater.id).length;

  if (!bestSeats.isLoaded && bestSeats.error) return null;

  return (
    <>
      <Button
        variant="quiet"
        aria-controls={isOpen ? id : undefined}
        aria-expanded={isOpen}
        className={cx('self-start', className)}
        onClick={() => setIsOpen(!isOpen)}
      >
        {isOpen ? 'Hide best seats' : `Best seats${count > 0 ? ` (${count})` : ''}`}
        {' '}<span className="sr-only">at {theater.name}</span>
      </Button>
      {isOpen ? (
        <div id={id} className="border-l-2 border-line pl-4">
          <TheaterSeats bestSeats={bestSeats} playing={playing} theater={theater} />
          <p className="mt-2 text-sm text-muted">
            Describe what the seats look like, and you can recognize the auditorium on the ticket site’s seat
            map. Only you can see this.
          </p>
        </div>
      ) : null}
    </>
  );
}
