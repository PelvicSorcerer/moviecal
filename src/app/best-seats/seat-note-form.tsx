'use client';

import { useId, useRef, useState, type FormEvent } from 'react';

import type { SeatNote } from '../../lib/seat-notes';
import { Alert, Button, cx, TextField } from '../ui';
import { controlClasses, describedBy, Field } from '../ui/field';
import type { SeatNoteDraft } from './use-best-seats';

/** Adding best seats, or changing them. */
export function SeatNoteForm({ auditorium = '', isBusy, note, onCancel, onSave, problem, theaterName }: {
  /** For adding one that the showtimes name. */
  auditorium?: string;
  isBusy: boolean;
  /** Left out to add one. */
  note?: SeatNote;
  onCancel: () => void;
  onSave: (draft: SeatNoteDraft) => void;
  problem: string | null;
  theaterName: string;
}) {
  const layoutId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<SeatNoteDraft>({
    auditorium: note?.auditorium ?? auditorium,
    bestRow: note?.bestRow ?? '',
    layout: note?.layout ?? '',
    rows: note?.rows ?? '',
  });
  const [isChecked, setIsChecked] = useState(false);
  const missing = {
    auditorium: draft.auditorium.trim() ? null : 'Enter the auditorium.',
    rows: draft.rows.trim() ? null : 'Enter the rows to buy in.',
  };
  const field = (name: keyof SeatNoteDraft) => ({
    autoComplete: 'off',
    name,
    onChange: (event: { target: { value: string } }) => setDraft({ ...draft, [name]: event.target.value }),
    value: draft[name],
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    setIsChecked(true);
    const wrong = missing.auditorium ? 'auditorium' : missing.rows ? 'rows' : null;

    if (wrong) formRef.current?.querySelector<HTMLInputElement>(`[name="${wrong}"]`)?.focus();
    else onSave(draft);
  }

  const layoutHint = 'Such as two aisles, four seats on each side.';

  return (
    <form
      ref={formRef}
      noValidate
      aria-label={`${note ? 'Change' : 'Add'} best seats at ${theaterName}`}
      className="flex flex-col gap-4 py-3"
      onSubmit={submit}
    >
      <TextField
        autoFocus
        label="Auditorium number"
        hint="Such as 11."
        error={isChecked ? missing.auditorium : null}
        inputClassName="max-w-40"
        {...field('auditorium')}
      />
      <Field id={layoutId} label="What the seats look like (optional)" hint={layoutHint}>
        <textarea
          id={layoutId}
          aria-describedby={describedBy(layoutId, { hint: layoutHint })}
          className={cx(controlClasses, 'max-w-xl')}
          rows={2}
          {...field('layout')}
        />
      </Field>
      <div className="flex flex-wrap gap-4">
        <TextField
          label="Rows to buy in"
          hint="Such as F, G."
          error={isChecked ? missing.rows : null}
          className="w-40"
          {...field('rows')}
        />
        <TextField label="Best row (optional)" hint="Such as F." className="w-40" {...field('bestRow')} />
      </div>
      {problem ? <Alert tone="error">{problem}</Alert> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" aria-disabled={isBusy}>{isBusy ? 'Saving…' : 'Save'}</Button>
        <Button variant="quiet" disabled={isBusy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
