import { useId, type InputHTMLAttributes } from 'react';

import { cx } from './cx';
import { controlClasses, describedBy, Field, type FieldOptions } from './field';

export type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> & FieldOptions & {
  /** Class names for the input itself. */
  inputClassName?: string;
};

/** A labelled single-line input. Pass any input attribute (type, name, value, onChange). */
export function TextField({
  label,
  hideLabel,
  hint,
  error,
  className,
  inputClassName,
  id,
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <Field id={fieldId} label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      <input
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, { hint, error })}
        className={cx(controlClasses, inputClassName)}
        {...props}
      />
    </Field>
  );
}
