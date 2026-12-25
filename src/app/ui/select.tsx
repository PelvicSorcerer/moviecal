import { useId, type SelectHTMLAttributes } from 'react';

import { cx } from './cx';
import { controlClasses, describedBy, Field, type FieldOptions } from './field';

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> & FieldOptions & {
  /** Class names for the select itself. */
  selectClassName?: string;
};

/** A labelled native select. Pass option elements as children. */
export function Select({
  label,
  hideLabel,
  hint,
  error,
  className,
  selectClassName,
  id,
  children,
  ...props
}: SelectProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <Field id={fieldId} label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      <select
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, { hint, error })}
        className={cx(controlClasses, selectClassName)}
        {...props}
      >
        {children}
      </select>
    </Field>
  );
}
