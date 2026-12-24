'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { Button } from './button';
import { cx } from './cx';
import { controlClasses, describedBy, Field } from './field';
import type { TextFieldProps } from './text-field';

export type PasswordFieldProps = Omit<TextFieldProps, 'type'>;

/**
 * A password input with a "Show password" button, so people can check what they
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
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          ref={inputRef}
          id={fieldId}
          type={visible ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, { hint, error })}
          className={cx(controlClasses, 'sm:flex-1', inputClassName)}
          {...props}
        />
        {ready ? (
          <Button aria-controls={fieldId} onClick={toggle} className="shrink-0">
            {visible ? 'Hide password' : 'Show password'}
          </Button>
        ) : null}
      </div>
      <span className="sr-only" aria-live="polite">{announcement}</span>
    </Field>
  );
}
