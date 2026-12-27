'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { cx } from './cx';
import { controlClasses, describedBy, Field } from './field';
import type { TextFieldProps } from './text-field';

export type PasswordFieldProps = Omit<TextFieldProps, 'type'>;

/** An eye, crossed out when pressing the button would hide the password. */
function EyeIcon({ crossedOut }: { crossedOut: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      {crossedOut ? <path d="m4 4 16 16" /> : null}
    </svg>
  );
}

/**
 * A password input with an eye button inside it, so people can check what they
 * typed without typing it twice. The button appears only once JavaScript runs.
 */
export function PasswordField({
  label,
  hideLabel,
  hint,
  error,
  className,
  inputClassName,
  id,
  ...props
}: PasswordFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const inputRef = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    setReady(true);

    const input = inputRef.current;
    // Hide again before the form is sent, so the browser treats the value as a
    // password, and when the page comes back from the back/forward cache.
    const hide = () => {
      if (input) input.type = 'password';
      setVisible(false);
      setAnnouncement('');
    };
    const form = input?.form;
    form?.addEventListener('submit', hide);
    window.addEventListener('pageshow', hide);
    return () => {
      form?.removeEventListener('submit', hide);
      window.removeEventListener('pageshow', hide);
    };
  }, []);

  function toggle() {
    setVisible(!visible);
    setAnnouncement(visible ? 'Your password is hidden.' : 'Your password is visible.');
  }

  return (
    <Field id={fieldId} label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      <div className="relative">
        <input
          ref={inputRef}
          id={fieldId}
          type={visible ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, { hint, error })}
          // Microsoft Edge adds its own eye; hide it once ours is there.
          className={cx(controlClasses, ready && 'pr-12 [&::-ms-reveal]:hidden', inputClassName)}
          {...props}
        />
        {ready ? (
          <button
            type="button"
            aria-label={visible ? 'Hide password' : 'Show password'}
            aria-controls={fieldId}
            onClick={toggle}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-lg text-muted transition-colors hover:text-ink"
          >
            <EyeIcon crossedOut={visible} />
          </button>
        ) : null}
      </div>
      <span className="sr-only" aria-live="polite">{announcement}</span>
    </Field>
  );
}
