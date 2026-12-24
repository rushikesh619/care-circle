// Indian phone numbers in the real flow (stage and production; owner decision, 24 Dec 2026).
// Ovi operates in India only, so the +91 country code is implied: people type a 10-digit mobile
// number, or a landline as STD code and number. The stored value always carries the country
// code. The server enforces the same rule (server/app-env.mts); a test keeps them in step.
//
// Stored forms:
//   mobile    +91XXXXXXXXXX        10 digits, first digit 6–9
//   landline  +91 SS NNNNNNNN      STD code without its leading 0 (2–4 digits, first 1–8) and
//                                  the number (6–8 digits, first 2–9); together 10 digits
//   public    112, 108 or 102      emergency contacts only
//
// While a field is being edited its value is a draft in the same shape ("+91" plus the digits
// typed so far, or "+91 " STD " " number), so a value is valid exactly when it is complete.
export type PhoneKind = 'MOBILE' | 'LANDLINE' | 'PUBLIC';
export const PUBLIC_NUMBERS = ['112', '108', '102'] as const;

const MOBILE = /^\+91([6-9]\d{9})$/;
const LANDLINE = /^\+91 ([1-8]\d{1,3}) ([2-9]\d{5,7})$/;
const MOBILE_DRAFT = /^\+91(\d{0,10})$/;
const LANDLINE_DRAFT = /^\+91 (\d{0,4}) (\d{0,8})$/;

/** Whether `value` is a complete Indian mobile or landline number in stored form. */
export function isIndianPhone(value: string): boolean {
  if (MOBILE.test(value)) return true;
  const m = LANDLINE.exec(value);
  return m !== null && m[1].length + m[2].length === 10;
}

export type PhoneParts =
  | { kind: 'MOBILE'; digits: string }
  | { kind: 'LANDLINE'; std: string; number: string }
  | { kind: 'PUBLIC'; number: string };

/** Splits a stored or draft value for editing. Anything unrecognised becomes a mobile draft. */
export function phoneParts(value: string): PhoneParts {
  if ((PUBLIC_NUMBERS as readonly string[]).includes(value))
    return { kind: 'PUBLIC', number: value };
  const landline = LANDLINE_DRAFT.exec(value);
  if (landline) return { kind: 'LANDLINE', std: landline[1], number: landline[2] };
  const mobile = MOBILE_DRAFT.exec(value);
  if (mobile) return { kind: 'MOBILE', digits: mobile[1] };
  return { kind: 'MOBILE', digits: mobileDigits(value) };
}

/** The draft value for a field after a change of kind or of one of its parts. */
export function phoneValue(parts: PhoneParts): string {
  if (parts.kind === 'PUBLIC') return parts.number;
  if (parts.kind === 'LANDLINE') return '+91 ' + parts.std + ' ' + parts.number;
  return '+91' + parts.digits;
}

/** An empty draft of the given kind. */
export const emptyPhone = (kind: PhoneKind): string =>
  phoneValue(
    kind === 'PUBLIC'
      ? { kind, number: '112' }
      : kind === 'LANDLINE'
        ? { kind, std: '', number: '' }
        : { kind, digits: '' },
  );

/**
 * Digits of a typed or pasted mobile number: anything but digits is dropped, and a leading
 * country code (91) or trunk 0 is removed when the number is longer than 10 digits.
 */
export function mobileDigits(input: string): string {
  let d = input.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  else if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

/** STD code digits as typed: digits only, without the leading trunk 0, at most 4. */
export const stdDigits = (input: string): string =>
  input.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4);

/** Landline number digits as typed: digits only, at most 8. */
export const landlineDigits = (input: string): string => input.replace(/\D/g, '').slice(0, 8);

/** Groups landline digits for reading: 8 → 4 4, 7 → 3 4, 6 → 3 3. */
export function groupLandline(digits: string): string {
  const cut = digits.length >= 8 ? 4 : 3;
  return digits.length > cut ? digits.slice(0, cut) + ' ' + digits.slice(cut) : digits;
}

/** True when no digit has been entered (an optional field left empty). */
export function phoneBlank(value: string): boolean {
  const parts = phoneParts(value);
  if (parts.kind === 'PUBLIC') return false;
  return parts.kind === 'MOBILE' ? parts.digits === '' : parts.std + parts.number === '';
}

/** Why a draft is not a valid number yet, in plain words; null when it is valid. */
export function phoneProblem(value: string, allowPublic = false): string | null {
  const parts = phoneParts(value);
  if (parts.kind === 'PUBLIC')
    return allowPublic ? null : 'Public emergency numbers can be used for contacts only.';
  if (parts.kind === 'MOBILE') {
    if (parts.digits.length !== 10) return 'Enter the 10-digit mobile number.';
    if (!/^[6-9]/.test(parts.digits)) return 'Mobile numbers start with 6, 7, 8 or 9.';
    return null;
  }
  if (!/^[1-8]\d{1,3}$/.test(parts.std)) return 'Enter the STD code, for example 020 or 011.';
  if (!/^[2-9]/.test(parts.number)) return 'Landline numbers start with a digit from 2 to 9.';
  if (parts.std.length + parts.number.length !== 10)
    return (
      'With STD code 0' +
      parts.std +
      ' the landline number has ' +
      (10 - parts.std.length) +
      ' digits.'
    );
  return null;
}

/** A stored number for reading: "+91 98765 43210", "020 2456 7890"; others unchanged. */
export function formatPhone(value: string): string {
  const mobile = MOBILE.exec(value);
  if (mobile) return '+91 ' + mobile[1].slice(0, 5) + ' ' + mobile[1].slice(5);
  const landline = LANDLINE.exec(value);
  if (landline && isIndianPhone(value)) return '0' + landline[1] + ' ' + groupLandline(landline[2]);
  return value;
}

/** All of a contact's numbers for display, the main one first, e.g. "+91 98765 43210 / 020 2456 7890". */
export function formatContactPhones(contact: {
  phone: string;
  otherPhones?: readonly string[];
}): string {
  return [contact.phone, ...(contact.otherPhones ?? [])].map(formatPhone).join(' / ');
}
