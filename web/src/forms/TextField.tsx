import { useId } from 'react';

/** Controlled counterpart of the ProfilesPage field. */
export function TextField({
  name,
  label,
  value,
  onChange,
  error,
  type,
  rows,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  type?: string;
  /** Renders a textarea of this height instead of an input. */
  rows?: number;
}) {
  const id = useId();
  const control = {
    id,
    name,
    value,
    onChange: (event: { target: { value: string } }) =>
      onChange(event.target.value),
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-error` : undefined,
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows ? (
        <textarea {...control} rows={rows} />
      ) : (
        <input {...control} type={type} />
      )}
      {error && (
        <p id={`${id}-error`} className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
