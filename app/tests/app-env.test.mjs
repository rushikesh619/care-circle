import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TEST_CODE,
  acceptsTestCode,
  appEnv,
  dataMode,
  fictionalPhone,
  indianPhone,
  phoneAllowed,
  phoneRefusal,
  realFlow,
  syntheticOnly,
  testCodeActive,
} from '../server/app-env.mts';
import { identifier } from '../server/identity.mts';
import { closedPolicy } from '../server/pilot-identifiers.mts';
import { contactsInput } from '../server/group-rules.mts';
import { insuranceInput } from '../server/recipient-rules.mts';
import { consentInput, consentTerms } from '../server/consent-rules.mts';
import { emailReachable } from '../server/notification-email.mts';

const dev = { APP_ENV: 'dev' },
  stage = { APP_ENV: 'stage' },
  production = { APP_ENV: 'production' };

/** Runs `fn` with APP_ENV set in the process environment, then restores it. */
function withAppEnv(value, fn) {
  const before = process.env.APP_ENV;
  if (value === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = value;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = before;
  }
}

test('APP_ENV selects the flow: dev is synthetic, stage and production are real', () => {
  assert.equal(appEnv({}), 'dev');
  assert.equal(appEnv({ APP_ENV: '' }), 'dev');
  assert.equal(appEnv({ APP_ENV: ' Stage ' }), 'stage');
  assert.equal(appEnv({ APP_ENV: 'PRODUCTION' }), 'production');
  assert.deepEqual(
    [realFlow({}), realFlow(dev), realFlow(stage), realFlow(production)],
    [false, false, true, true],
  );
  assert.deepEqual(
    [dataMode(dev), dataMode(stage), dataMode(production)],
    ['synthetic', 'real', 'real'],
  );
});

test('an unknown APP_ENV stops the process instead of guessing a flow', () => {
  for (const bad of ['prod', 'staging', 'real', 'test', 'development'])
    assert.throws(() => appEnv({ APP_ENV: bad }), /APP_ENV must be dev, stage or production/, bad);
});

test('QA infrastructure and test runs can never run the real flow', () => {
  for (const real of ['stage', 'production']) {
    assert.throws(
      () => appEnv({ APP_ENV: real, CARE_CIRCLE_STAGE: 'synthetic-qa' }),
      /must be dev for QA/,
    );
    assert.throws(() => appEnv({ APP_ENV: real, NODE_ENV: 'test' }), /must be dev for QA/);
  }
  assert.equal(
    appEnv({ APP_ENV: 'dev', CARE_CIRCLE_STAGE: 'synthetic-qa', NODE_ENV: 'test' }),
    'dev',
  );
  assert.equal(appEnv({ APP_ENV: 'stage', CARE_CIRCLE_STAGE: 'synthetic-atlas' }), 'stage');
});

test('the synthetic flow sees only synthetic records; the real flow sees every record', () => {
  assert.deepEqual(syntheticOnly(dev), { synthetic: true });
  assert.deepEqual(syntheticOnly({}), { synthetic: true });
  assert.deepEqual(syntheticOnly(stage), {});
  assert.deepEqual(syntheticOnly(production), {});
});

test('phone numbers: fictional only in dev, Indian mobile or landline in the real flow', () => {
  assert.equal(phoneAllowed('+12025550142', dev), true);
  assert.equal(phoneAllowed('+919876543210', dev), false);
  assert.equal(phoneRefusal(dev), 'SYNTHETIC_PHONE_REQUIRED');
  for (const ok of [
    '+919876543210',
    '+916000000000',
    '+91 20 24567890',
    '+91 11 23456789',
    '+91 755 2345678',
    '+91 2162 234567',
  ])
    for (const env of [stage, production]) assert.equal(phoneAllowed(ok, env), true, ok);
  for (const bad of [
    '9876543210', // no country code
    '+913221567890', // mobile starting with 3
    '+91876756130211', // 12 digits
    '+91987654321', // 9 digits
    '+12025550142', // not Indian
    '+442071234567',
    '+0919876543210',
    '+91 98765 43210', // a mobile written with spaces
    '+91 020 24567890', // STD code with its trunk 0
    '+91 20 2456789', // 9 digits in all
    '+91 20 14567890', // number starting with 1
    '+91 9 123456789', // one-digit STD code
    '+91-9876543210',
    '+91 20 2456wxyz',
    '',
  ])
    for (const env of [stage, production]) assert.equal(phoneAllowed(bad, env), false, bad);
  assert.equal(phoneRefusal(stage), 'VALIDATION_FAILED');
  assert.equal(fictionalPhone.test('+12025550199'), true);
  assert.equal(indianPhone('+12025550199'), false);
});

test('account emails: invited or fictional in dev, any well-formed address in the real flow', () => {
  assert.throws(() => identifier('priya@gmail.com', closedPolicy, false), {
    status: 422,
    code: 'SYNTHETIC_IDENTIFIER_REQUIRED',
  });
  assert.equal(identifier(' Priya@Gmail.com ', closedPolicy, true), 'priya@gmail.com');
  // Pilot accounts keep working after the switch.
  assert.equal(identifier('alex@example.test', closedPolicy, true), 'alex@example.test');
  for (const bad of ['priya', 'priya@', '@gmail.com', 'a b@gmail.com', 'priya@gmail', 'a@b@c.com'])
    assert.throws(
      () => identifier(bad, closedPolicy, true),
      { status: 422, code: 'VALIDATION_FAILED' },
      bad,
    );
});

test('emergency contacts and insurance follow the flow of the running process', () => {
  const contact = (phone) => [{ name: 'Asha', category: 'FAMILY', phone, priority: 1 }];
  withAppEnv(undefined, () => {
    assert.doesNotThrow(() => contactsInput(contact('+12025550142')));
    assert.throws(() => contactsInput(contact('+919876543210')), {
      code: 'SYNTHETIC_PHONE_REQUIRED',
    });
    assert.throws(() => insuranceInput({ tpaPhone: '+919876543210' }), {
      code: 'SYNTHETIC_PHONE_REQUIRED',
    });
  });
  withAppEnv('stage', () => {
    assert.doesNotThrow(() => contactsInput(contact('+919876543210')));
    assert.throws(() => contactsInput(contact('98765 43210')), {
      status: 422,
      code: 'VALIDATION_FAILED',
    });
    assert.deepEqual(insuranceInput({ tpaPhone: '+918001234567' }), { tpaPhone: '+918001234567' });
    assert.throws(() => insuranceInput({ tpaPhone: '1800-123-4567' }), {
      status: 422,
      code: 'VALIDATION_FAILED',
    });
    // Public emergency codes and the review-mark rule are the same in both flows.
    assert.doesNotThrow(() =>
      contactsInput([
        { name: 'Public ambulance', category: 'AMBULANCE', phone: '108', priority: 1 },
      ]),
    );
    assert.throws(
      () => contactsInput([{ ...contact('+919876543210')[0], verifiedAt: new Date() }]),
      { code: 'SYNTHETIC_DATA_ONLY' },
    );
    // Extra numbers of a contact follow the same rules and may not repeat a number.
    const withOther = (otherPhones) => [{ ...contact('+919876543210')[0], otherPhones }];
    assert.doesNotThrow(() => contactsInput(withOther(['+91 20 24567890', '108'])));
    assert.throws(() => contactsInput(withOther(['+913221567890'])), { code: 'VALIDATION_FAILED' });
    assert.throws(() => contactsInput(withOther(['+919876543210'])), { code: 'VALIDATION_FAILED' });
    assert.throws(
      () =>
        contactsInput(
          withOther([
            '+918123456781',
            '+918123456782',
            '+918123456783',
            '+918123456784',
            '+918123456785',
          ]),
        ),
      { code: 'VALIDATION_FAILED' },
    );
  });
});

test('each flow records its own consent notice and refuses the other one', () => {
  const synthetic = consentTerms(false),
    real = consentTerms(true);
  assert.deepEqual(synthetic, { noticeVersion: 'synthetic-v1', scope: 'SYNTHETIC_TEST_ONLY' });
  assert.deepEqual(real, { noticeVersion: 'v1-draft', scope: 'CARE_COORDINATION' });
  for (const authorityType of ['SELF', 'AUTHORIZED_REPRESENTATIVE']) {
    assert.equal(consentInput({ authorityType, ...real }, real), authorityType);
    assert.throws(() => consentInput({ authorityType, ...synthetic }, real), {
      code: 'CONSENT_REQUIRED',
    });
    assert.throws(() => consentInput({ authorityType, ...real }, synthetic), {
      code: 'CONSENT_REQUIRED',
    });
  }
  assert.throws(() => consentInput({ authorityType: 'OTHER_REVIEWED', ...real }, real), {
    code: 'CONSENT_REQUIRED',
  });
  withAppEnv('production', () =>
    assert.equal(consentInput({ authorityType: 'SELF', ...real }), 'SELF'),
  );
  withAppEnv('dev', () =>
    assert.equal(consentInput({ authorityType: 'SELF', ...synthetic }), 'SELF'),
  );
});

test('email reaches any verified registered address in the real flow, never a fictional one', () => {
  const user = (emailNormalized) => ({
    emailNormalized,
    emailVerifiedAt: new Date(),
    disabledAt: null,
  });
  assert.equal(emailReachable(user('priya@gmail.com'), closedPolicy, false), false);
  assert.equal(emailReachable(user('priya@gmail.com'), closedPolicy, true), true);
  assert.equal(emailReachable(user('alex@example.test'), closedPolicy, true), false);
  assert.equal(
    emailReachable({ ...user('priya@gmail.com'), emailVerifiedAt: null }, closedPolicy, true),
    false,
  );
  assert.equal(
    emailReachable({ ...user('priya@gmail.com'), disabledAt: new Date() }, closedPolicy, true),
    false,
  );
});

test('the fixed test code is accepted only in dev, never in stage or production', () => {
  assert.equal(TEST_CODE, '111111');
  assert.deepEqual(
    [testCodeActive({}), testCodeActive(dev), testCodeActive(stage), testCodeActive(production)],
    [true, true, false, false],
  );
  assert.equal(acceptsTestCode('111111', dev), true);
  assert.equal(acceptsTestCode('111111', stage), false);
  assert.equal(acceptsTestCode('111111', production), false);
  // Only the exact code, and only a string, is ever accepted.
  for (const other of ['1111', '111112', '', ' 111111', '111111 ', 111111, null, undefined])
    assert.equal(acceptsTestCode(other, dev), false, String(other));
});
