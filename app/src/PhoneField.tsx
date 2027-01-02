// An Indian phone number field for the real flow: Mobile (10 digits, +91 implied), Landline
// (STD code and number, shown apart) or, for emergency contacts, a public emergency number.
// Only digits can be typed. The value is a draft in stored form (see phone-rules.mts).
import { useId, useState } from 'react';
import {
  PUBLIC_NUMBERS,
  emptyPhone,
  groupLandline,
  landlineDigits,
  mobileDigits,
  phoneBlank,
  phoneParts,
  phoneProblem,
  phoneValue,
  stdDigits,
  type PhoneKind,
} from './phone-rules.mts';

export function PhoneField({
  label,
  value,
  onChange,
  allowPublic = false,
  required = false,
  disabled = false,
  onRemove,
  onDefault,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  allowPublic?: boolean;
  required?: boolean;
  disabled?: boolean;
  /** Shown as a Remove button beside the type, for an extra number that can be taken away. */
  onRemove?: () => void;
  /**
   * Shown as a "Make default" button, for a complete extra number that can become the one the
   * Call button uses.
   */
  onDefault?: () => void;
}) {
  const id = useId(),
    [touched, setTouched] = useState(false);
  const parts = phoneParts(value);
  // Explained once the person leaves the field, not while they are still typing.
  const problem = !touched || phoneBlank(value) ? null : phoneProblem(value, allowPublic);
  return (
    <fieldset
      className="phone-field"
      disabled={disabled}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setTouched(true);
      }}
    >
      <legend>{label}</legend>
      <div className="phone-type">
        <select
          aria-label={label + ' type'}
          value={parts.kind}
          onChange={(e) => onChange(emptyPhone(e.target.value as PhoneKind))}
        >
          <option value="MOBILE">Mobile</option>
          <option value="LANDLINE">Landline</option>
          {allowPublic && <option value="PUBLIC">Public emergency (112, 108, 102)</option>}
        </select>
        {onDefault && (
          <button
            type="button"
            aria-label={'Make ' + label + ' the default number'}
            onClick={onDefault}
          >
            Make default
          </button>
        )}
        {onRemove && (
          <button type="button" aria-label={'Remove ' + label} onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
      {parts.kind === 'MOBILE' && (
        <span className="phone-box">
          <span className="phone-prefix" aria-hidden="true">
            +91
          </span>
          <input
            aria-label={label + ' mobile number'}
            aria-describedby={problem ? id : undefined}
            aria-invalid={problem ? true : undefined}
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="98765 43210"
            required={required}
            value={parts.digits}
            onChange={(e) =>
              onChange(phoneValue({ ...parts, digits: mobileDigits(e.target.value) }))
            }
          />
        </span>
      )}
      {parts.kind === 'LANDLINE' && (
        <div className="phone-inputs">
          <label className="phone-part phone-std">
            <span className="phone-caption">STD code</span>
            <span className="phone-box">
              <span className="phone-prefix" aria-hidden="true">
                0
              </span>
              <input
                aria-label={label + ' STD code'}
                inputMode="numeric"
                placeholder="20"
                required={required}
                value={parts.std}
                onChange={(e) => onChange(phoneValue({ ...parts, std: stdDigits(e.target.value) }))}
              />
            </span>
          </label>
          <label className="phone-part">
            <span className="phone-caption">Number</span>
            <span className="phone-box">
              <input
                aria-label={label + ' landline number'}
                aria-describedby={problem ? id : undefined}
                aria-invalid={problem ? true : undefined}
                inputMode="numeric"
                placeholder="2XXX XXXX"
                required={required}
                value={groupLandline(parts.number)}
                onChange={(e) =>
                  onChange(phoneValue({ ...parts, number: landlineDigits(e.target.value) }))
                }
              />
            </span>
          </label>
        </div>
      )}
      {parts.kind === 'PUBLIC' && (
        <select
          aria-label={label + ' public emergency number'}
          value={parts.number}
          onChange={(e) => onChange(e.target.value)}
        >
          {PUBLIC_NUMBERS.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      )}
      {problem && (
        <small id={id} className="field-problem">
          {problem}
        </small>
      )}
    </fieldset>
  );
}
