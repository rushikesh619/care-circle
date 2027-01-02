import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consentTerms,
  dialLinksEnabled,
  parseDataMode,
  fictionalPhonePattern,
  wording,
} from '../src/app-mode.mts';
import { isIndianPhone } from '../src/phone-rules.mts';
import { creationBody, unknownHealth } from '../src/onboarding-rules.mts';
import { dataMode, fictionalPhone, indianPhone } from '../server/app-env.mts';
import { consentInput, consentTerms as serverConsentTerms } from '../server/consent-rules.mts';

test('the flow comes only from a healthy server answer; only an explicit "real" is real', () => {
  assert.equal(parseDataMode({ status: 'ok', dataMode: 'real' }), 'real');
  assert.equal(parseDataMode({ status: 'ok', dataMode: 'synthetic' }), 'synthetic');
  // An older server without the field, or an unexpected value, is treated as synthetic.
  assert.equal(parseDataMode({ status: 'ok' }), 'synthetic');
  assert.equal(parseDataMode({ status: 'ok', dataMode: 'REAL' }), 'synthetic');
  assert.equal(parseDataMode({ status: 'ok', dataMode: true }), 'synthetic');
  // Not the API's own answer (captive portal, HTML page, error): no decision.
  for (const other of [
    null,
    undefined,
    '',
    'real',
    [],
    {},
    { dataMode: 'real' },
    { status: 'down', dataMode: 'real' },
  ])
    assert.equal(parseDataMode(other), null);
});

test('client and server name the flows the same way', () => {
  assert.equal(
    parseDataMode({ status: 'ok', dataMode: dataMode({ APP_ENV: 'dev' }) }),
    'synthetic',
  );
  assert.equal(parseDataMode({ status: 'ok', dataMode: dataMode({ APP_ENV: 'stage' }) }), 'real');
  assert.equal(
    parseDataMode({ status: 'ok', dataMode: dataMode({ APP_ENV: 'production' }) }),
    'real',
  );
});

test('client and server agree on consent terms, and the server accepts what the form sends', () => {
  assert.deepEqual(consentTerms('synthetic'), serverConsentTerms(false));
  assert.deepEqual(consentTerms('real'), serverConsentTerms(true));
  const draft = {
    group: 'Sharma family',
    recipient: 'Asha Sharma',
    timezone: 'Asia/Kolkata',
    health: unknownHealth,
    authority: 'AUTHORIZED_REPRESENTATIVE',
  };
  const real = creationBody(draft, consentTerms('real'));
  assert.deepEqual(real.consent, {
    authorityType: 'AUTHORIZED_REPRESENTATIVE',
    noticeVersion: 'v1-draft',
    scope: 'CARE_COORDINATION',
  });
  assert.equal(consentInput(real.consent, serverConsentTerms(true)), 'AUTHORIZED_REPRESENTATIVE');
  // Without terms the form keeps sending the synthetic notice, which the real flow refuses.
  const synthetic = creationBody(draft);
  assert.equal(
    consentInput(synthetic.consent, serverConsentTerms(false)),
    'AUTHORIZED_REPRESENTATIVE',
  );
  assert.throws(() => consentInput(synthetic.consent, serverConsentTerms(true)), {
    code: 'CONSENT_REQUIRED',
  });
});

test('the client phone rules match the server rule in each flow', () => {
  const samples = [
    '+12025550142',
    '+919876543210',
    '+442071234567',
    '9876543210',
    '+0123456789',
    '+91 98765 43210',
    '+1234567',
    '108',
    '',
  ];
  const form = new RegExp('^(?:' + fictionalPhonePattern + ')$');
  for (const phone of [
    ...samples,
    '+913221567890',
    '+91876756130211',
    '+91 20 24567890',
    '+91 20 2456789',
    '+91 755 2345678',
    '+91 020 24567890',
  ]) {
    assert.equal(form.test(phone), fictionalPhone.test(phone), 'synthetic ' + phone);
    assert.equal(isIndianPhone(phone), indianPhone(phone), 'real ' + phone);
  }
});

test('both flows define every piece of wording', () => {
  const synthetic = wording('synthetic'),
    real = wording('real');
  assert.deepEqual(Object.keys(real).sort(), Object.keys(synthetic).sort());
  for (const [key, value] of [...Object.entries(synthetic), ...Object.entries(real)]) {
    assert.equal(typeof value, 'string', key);
    assert.ok(value.trim().length > 0, key);
  }
});

test('the real flow never tells a user their data is fictional or a test', () => {
  for (const [key, value] of Object.entries(wording('real')))
    assert.doesNotMatch(
      value,
      /synthetic|fictional|staging|pilot|\btest\b|example\.test|1202555|operator|development/i,
      key,
    );
  // It still says what the app is not, and where consent can be withdrawn.
  assert.match(wording('real').emergencyDisclaimer, /emergency call 112/);
  assert.match(wording('real').consentNotice, /withdraw this consent from Privacy\.$/);
  // The notice's version is shown on a line of its own, from the terms the circle records.
  assert.equal(wording('real').consentVersionLabel, 'Notice version');
  assert.equal(consentTerms('real').noticeVersion, 'v1-draft');
  assert.doesNotMatch(wording('real').consentNotice, /v1-draft/);
  assert.match(wording('real').vaultUnscanned, /not virus-scanned/);
});

test('what follows registering, a reset request and an invitation is worded for each flow', () => {
  const real = wording('real'),
    synthetic = wording('synthetic');
  // Both say where the code went and how long it lasts, without saying whether the address
  // has an account.
  for (const copy of [real, synthetic]) {
    assert.match(copy.registerSent, /^(Registration submitted\. )?If this address can register,/);
    assert.match(copy.registerSent, /verification code is on its way/);
    assert.match(copy.resetSent, /^If an account exists for this address,/);
    for (const text of [copy.registerSent, copy.resetSent])
      assert.match(text, /spam folder; the code expires in 10 minutes\./);
  }
  // Only a development setup has an operator who can issue a code by hand.
  assert.match(synthetic.registerSent, /ask the local development operator\.$/);
  assert.match(synthetic.resetSent, /ask the local development operator\.$/);
  assert.match(real.registerSent, /10 minutes\.$/);
  assert.match(real.resetSent, /10 minutes\.$/);
  // The invitation form keeps its test labels in the synthetic flow only.
  assert.equal(synthetic.inviteEmail, 'Test email addresses');
  assert.equal(real.inviteEmail, 'Email addresses');
  assert.equal(synthetic.inviteEmailOne, 'Their test email address');
  assert.equal(real.inviteEmailOne, 'Their email address');
  for (const copy of [real, synthetic]) assert.match(copy.inviteHelp, /lasts 72 hours/);
  // Only the test version restricts which addresses can be invited.
  assert.match(synthetic.inviteHelp, /@example\.test/);
  assert.equal(real.inviteHelp, 'An invitation lasts 72 hours.');
});

test('the synthetic flow keeps its warnings', () => {
  const copy = wording('synthetic');
  assert.match(copy.authNotice, /No real patient data/);
  assert.match(copy.consentConfirm, /synthetic test data/);
  assert.match(copy.registerHint, /Never enter real patient information/);
});

test('saved numbers become call links only in the real flow', () => {
  assert.equal(dialLinksEnabled('real'), true);
  // Test numbers are fictional, and nobody may ring 112 from a test screen.
  assert.equal(dialLinksEnabled('synthetic'), false);
  assert.match(wording('synthetic').emergencyCallNote, /Calling is switched off/);
  assert.match(wording('synthetic').contactsHelp, /these are not dial links/);
  // The real flow says what the buttons do, and no longer claims there are no dial links.
  assert.match(wording('real').emergencyCallNote, /does not place calls for you/);
  assert.doesNotMatch(wording('real').contactsHelp, /not dial links/);
  assert.match(wording('real').contactsHelp, /becomes a call button/);
});
