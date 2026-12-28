'use client';

import { useId, useRef, useState, type ReactNode } from 'react';

import { Button, TextField, buttonClasses, type ButtonVariant } from '../../ui';
import { findNameProblem } from '../friends-requests';

/** A button that opens a question or a form under it, and has the focus again once that closes. */
export function Disclosure({ label, accessibleLabel, variant = 'quiet', className, children }: {
  accessibleLabel?: string;
  children: (close: () => void) => ReactNode;
  className?: string;
  label: string;
  variant?: ButtonVariant;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={isOpen}
        aria-label={accessibleLabel}
        className={buttonClasses({ variant, className })}
        onClick={() => setIsOpen(true)}
      >
        {label}
      </button>
      {isOpen ? (
        <div className="basis-full">
          {children(() => {
            setIsOpen(false);
            buttonRef.current?.focus();
          })}
        </div>
      ) : null}
    </>
  );
}

/** Asked before something that can't be taken back. */
export function Question({
  title, message, cancelLabel = 'Cancel', confirmLabel, busyLabel, isBusy, onConfirm, onCancel,
}: {
  busyLabel: string;
  cancelLabel?: string;
  confirmLabel: string;
  isBusy: boolean;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
}) {
  const id = useId();

  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-message`}
      className="rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-ink [overflow-wrap:anywhere]"
    >
      <h3 id={`${id}-title`} className="text-base font-semibold">{title}</h3>
      <p id={`${id}-message`} className="mt-1">{message}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button autoFocus disabled={isBusy} onClick={onCancel}>{cancelLabel}</Button>
        <Button variant="danger" disabled={isBusy} onClick={onConfirm}>
          {isBusy ? busyLabel : confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/** Changes one name. `onSave` closes the form if it worked. */
export function NameForm({ label, hint, limit, initialName, isBusy, onSave, onCancel }: {
  hint: string;
  initialName: string;
  isBusy: boolean;
  label: string;
  limit: number;
  onCancel: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      noValidate
      className="flex flex-col gap-4 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        const problem = findNameProblem(name, limit);
        setError(problem);
        if (!problem && !isBusy) onSave(name);
      }}
    >
      <TextField
        autoFocus
        label={label}
        hint={hint}
        error={error}
        autoComplete="off"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={isBusy}>{isBusy ? 'Saving…' : 'Save'}</Button>
        <Button variant="quiet" disabled={isBusy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
