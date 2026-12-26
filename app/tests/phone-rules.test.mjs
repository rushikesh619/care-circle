import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyPhone,
  formatContactPhones,
  formatPhone,
  groupLandline,
  isIndianPhone,
  landlineDigits,
  mobileDigits,
  phoneBlank,
  phoneParts,
  phoneProblem,
  phoneValue,
  stdDigits,
} from '../src/phone-rules.mts';

test('a mobile number is typed without +91 and stored with it', () => {
  assert.equal(mobileDigits('98765 43210'), '9876543210');
  assert.equal(mobileDigits('+91 98765 43210'), '9876543210');
  assert.equal(mobileDigits('09876543210'), '9876543210');
  assert.equal(mobileDigits('98abc76-54'), '987654');
  assert.equal(mobileDigits('987654321099'), '9876543210');
  const stored = phoneValue({ kind: 'MOBILE', digits: '9876543210' });
  assert.equal(stored, '+919876543210');
  assert.equal(isIndianPhone(stored), true);
  assert.deepEqual(phoneParts(stored), { kind: 'MOBILE', digits: '9876543210' });
});

test('mobile numbers need 10 digits starting 6 to 9', () => {
  assert.equal(phoneProblem('+919876543210'), null);
  assert.equal(phoneProblem('+916123456789'), null);
  assert.match(phoneProblem('+913221567890'), /start with 6, 7, 8 or 9/);
  assert.match(phoneProblem('+9198765'), /10-digit/);
  assert.match(phoneProblem(''), /10-digit/);
});

test('a landline keeps its STD code apart from the number', () => {
  assert.equal(stdDigits('020'), '20');
  assert.equal(stdDigits('0 7 5 5'), '755');
  assert.equal(stdDigits('02162 9'), '2162');
  assert.equal(landlineDigits('2456 7890 12'), '24567890');
  const stored = phoneValue({ kind: 'LANDLINE', std: '20', number: '24567890' });
  assert.equal(stored, '+91 20 24567890');
  assert.equal(isIndianPhone(stored), true);
  assert.deepEqual(phoneParts(stored), { kind: 'LANDLINE', std: '20', number: '24567890' });
  assert.equal(phoneProblem(stored), null);
  assert.equal(phoneProblem('+91 755 2345678'), null);
  assert.match(phoneProblem('+91 20 2456789'), /020 the landline number has 8 digits/);
  assert.match(phoneProblem('+91  24567890'), /STD code/);
  assert.match(phoneProblem('+91 20 14567890'), /2 to 9/);
  assert.equal(groupLandline('24567890'), '2456 7890');
  assert.equal(groupLandline('2345678'), '234 5678');
  assert.equal(groupLandline('234567'), '234 567');
});

test('public emergency numbers are for contacts only; blank drafts are recognised', () => {
  assert.equal(phoneProblem('108', true), null);
  assert.match(phoneProblem('108'), /contacts only/);
  assert.equal(emptyPhone('PUBLIC'), '112');
  assert.equal(emptyPhone('MOBILE'), '+91');
  assert.equal(emptyPhone('LANDLINE'), '+91  ');
  for (const blank of ['', '+91', '+91  ']) assert.equal(phoneBlank(blank), true, blank);
  for (const given of ['+919', '+91 2 ', '108']) assert.equal(phoneBlank(given), false, given);
});

test('stored numbers read naturally; anything else is shown unchanged', () => {
  assert.equal(formatPhone('+919876543210'), '+91 98765 43210');
  assert.equal(formatPhone('+91 20 24567890'), '020 2456 7890');
  assert.equal(formatPhone('+91 755 2345678'), '0755 234 5678');
  assert.equal(formatPhone('+12025550142'), '+12025550142');
  assert.equal(formatPhone('108'), '108');
});

test('a contact with more than one number shows them all, the main one first', () => {
  assert.equal(formatContactPhones({ phone: '+919876543210' }), '+91 98765 43210');
  assert.equal(
    formatContactPhones({ phone: '+919876543210', otherPhones: ['+91 20 24567890', '108'] }),
    '+91 98765 43210 / 020 2456 7890 / 108',
  );
});
