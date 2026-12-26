import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EmailDeliveryError,
  budgetDay,
  challengeEmail,
  createChallengeDelivery,
  createMailer,
  emailConfig,
  inBackground,
  recoveryCodesEmail,
} from '../server/email.mts';

const apiKey = 're_' + 'x'.repeat(30);
const base = {
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: apiKey,
  EMAIL_FROM: 'Pilot@Mail.Example.org',
  CARE_CIRCLE_PUBLIC_ORIGIN: 'https://care-circle-pilot.onrender.com',
};
const enabled = (overrides = {}) => emailConfig({ ...base, ...overrides });

function recordingFetch(response = () => new Response(JSON.stringify({ id: 'msg_1' }))) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return response();
  };
  return { calls, fetchImpl };
}

test('email delivery is disabled unless a provider is configured', () => {
  assert.deepEqual(emailConfig({}), { enabled: false });
  assert.deepEqual(emailConfig({ EMAIL_PROVIDER: '' }), { enabled: false });
  assert.deepEqual(emailConfig({ EMAIL_PROVIDER: 'none', EMAIL_API_KEY: apiKey }), {
    enabled: false,
  });
});

test('valid configuration is normalized with defaults', () => {
  assert.deepEqual(enabled(), {
    enabled: true,
    provider: 'resend',
    apiKey,
    fromAddress: 'pilot@mail.example.org',
    fromName: 'Ovi',
    dailyLimit: 80,
    appOrigin: 'https://care-circle-pilot.onrender.com',
  });
  const brevo = enabled({
    EMAIL_PROVIDER: 'brevo',
    EMAIL_FROM_NAME: "Care Circle O'Pilot",
    EMAIL_DAILY_LIMIT: '250',
    CARE_CIRCLE_PUBLIC_ORIGIN: '',
  });
  assert.equal(brevo.provider, 'brevo');
  assert.equal(brevo.fromName, "Care Circle O'Pilot");
  assert.equal(brevo.dailyLimit, 250);
  assert.equal(brevo.appOrigin, null);
  // CI passes unset repository variables as empty strings; they mean "use the default".
  const blanks = enabled({ EMAIL_FROM_NAME: '', EMAIL_DAILY_LIMIT: '' });
  assert.equal(blanks.fromName, 'Ovi');
  assert.equal(blanks.dailyLimit, 80);
});

test('invalid configuration fails at startup with actionable messages', () => {
  const cases = [
    [{ EMAIL_PROVIDER: 'smtp' }, /EMAIL_PROVIDER/],
    [{ EMAIL_API_KEY: '' }, /EMAIL_API_KEY/],
    [{ EMAIL_API_KEY: 'short' }, /EMAIL_API_KEY/],
    [{ EMAIL_API_KEY: 'has space ' + 'x'.repeat(20) }, /EMAIL_API_KEY/],
    [{ EMAIL_FROM: 'not-an-address' }, /EMAIL_FROM/],
    [{ EMAIL_FROM: undefined }, /EMAIL_FROM/],
    [{ EMAIL_FROM_NAME: 'Evil\r\nBcc: x@example.org' }, /EMAIL_FROM_NAME/],
    [{ EMAIL_FROM_NAME: 'x'.repeat(65) }, /EMAIL_FROM_NAME/],
    [{ EMAIL_DAILY_LIMIT: '0' }, /EMAIL_DAILY_LIMIT/],
    [{ EMAIL_DAILY_LIMIT: '10000' }, /EMAIL_DAILY_LIMIT/],
    [{ EMAIL_DAILY_LIMIT: '1.5' }, /EMAIL_DAILY_LIMIT/],
    [{ NODE_ENV: 'test' }, /automated QA/],
    [{ CARE_CIRCLE_STAGE: 'synthetic-qa' }, /automated QA/],
  ];
  for (const [overrides, message] of cases)
    assert.throws(() => enabled(overrides), message, JSON.stringify(overrides));
});

test('Resend adapter sends one bearer-authenticated JSON message', async () => {
  const { calls, fetchImpl } = recordingFetch();
  const result = await createMailer(enabled(), fetchImpl).send({
    to: 'priya@gmail.com',
    subject: 'S',
    text: 'T',
    html: '<p>H</p>',
  });
  assert.deepEqual(result, { providerId: 'msg_1' });
  assert.equal(calls.length, 1);
  const [{ url, init, body }] = calls;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
  assert.equal(init.headers['api-key'], undefined);
  assert.deepEqual(body, {
    from: 'Ovi <pilot@mail.example.org>',
    to: ['priya@gmail.com'],
    subject: 'S',
    text: 'T',
    html: '<p>H</p>',
  });
});

test('Brevo adapter uses the api-key header and transactional payload', async () => {
  const { calls, fetchImpl } = recordingFetch(
    () => new Response(JSON.stringify({ messageId: '<m@brevo>' }), { status: 201 }),
  );
  const result = await createMailer(enabled({ EMAIL_PROVIDER: 'brevo' }), fetchImpl).send({
    to: 'priya@gmail.com',
    subject: 'S',
    text: 'T',
    html: '<p>H</p>',
  });
  assert.deepEqual(result, { providerId: '<m@brevo>' });
  const [{ url, init, body }] = calls;
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(init.headers['api-key'], apiKey);
  assert.equal(init.headers.Authorization, undefined);
  assert.deepEqual(body, {
    sender: { name: 'Ovi', email: 'pilot@mail.example.org' },
    to: [{ email: 'priya@gmail.com' }],
    subject: 'S',
    textContent: 'T',
    htmlContent: '<p>H</p>',
  });
});

test('an unparsable acknowledgement still counts as delivered', async () => {
  const { fetchImpl } = recordingFetch(() => new Response('accepted', { status: 202 }));
  const result = await createMailer(enabled(), fetchImpl).send({
    to: 'a@example.org',
    subject: 'S',
    text: 'T',
    html: 'H',
  });
  assert.deepEqual(result, { providerId: null });
});

test('provider failures map to safe error codes without leaking key or recipient', async () => {
  const message = { to: 'priya@gmail.com', subject: 'S', text: 'T', html: 'H' };
  const expectFailure = async (fetchImpl, code, status) => {
    await assert.rejects(createMailer(enabled(), fetchImpl, 50).send(message), (error) => {
      assert.ok(error instanceof EmailDeliveryError);
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      assert.ok(!error.message.includes(apiKey));
      assert.ok(!error.message.includes('priya'));
      return true;
    });
  };
  const status = (s) => async () => new Response('{"message":"bad ' + apiKey + '"}', { status: s });
  await expectFailure(status(401), 'PROVIDER_REJECTED', 401);
  await expectFailure(status(422), 'PROVIDER_REJECTED', 422);
  await expectFailure(status(429), 'PROVIDER_UNAVAILABLE', 429);
  await expectFailure(status(503), 'PROVIDER_UNAVAILABLE', 503);
  await expectFailure(
    async () => {
      throw new TypeError('fetch failed');
    },
    'PROVIDER_UNAVAILABLE',
    null,
  );
  await expectFailure(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        // AbortSignal.timeout does not keep the event loop alive; a hanging provider would.
        const hang = setTimeout(() => reject(new Error('timeout signal never fired')), 5000);
        init.signal.addEventListener('abort', () => {
          clearTimeout(hang);
          reject(init.signal.reason);
        });
      }),
    'PROVIDER_TIMEOUT',
    null,
  );
});

test('mailer refuses malformed recipients before contacting the provider', async () => {
  const { calls, fetchImpl } = recordingFetch();
  await assert.rejects(
    createMailer(enabled(), fetchImpl).send({
      to: 'x@y\r\nBcc: z@example.org',
      subject: 'S',
      text: 'T',
      html: 'H',
    }),
    (error) => error.code === 'PROVIDER_REJECTED',
  );
  assert.equal(calls.length, 0);
});

test('challenge emails carry only the code, expiry and synthetic-data notice', () => {
  const verify = challengeEmail('verify', 'a@example.org', '012345', 'https://pilot.example.org');
  assert.equal(verify.to, 'a@example.org');
  assert.equal(verify.subject, 'Your Ovi verification code');
  assert.match(verify.text, /verify your email address at https:\/\/pilot\.example\.org/);
  assert.match(verify.text, /\n012345\n/);
  assert.match(verify.text, /10 minutes/);
  assert.match(verify.text, /synthetic test data only/);
  assert.match(verify.html, />012345</);
  const reset = challengeEmail('reset', 'a@example.org', '654321', null);
  assert.equal(reset.subject, 'Your Ovi password reset code');
  assert.match(reset.text, /^Use this code to reset your password:/);
  assert.match(reset.text, /password is unchanged/);
  const hostile = challengeEmail('verify', 'a@example.org', '012345', 'https://x"><script>');
  assert.ok(!hostile.html.includes('<script>'));
  assert.ok(hostile.html.includes('&quot;&gt;&lt;script&gt;'));
  assert.throws(() => challengeEmail('verify', 'a@example.org', '1234', null), /six digits/);
  assert.throws(() => challengeEmail('verify', 'a@example.org', '12345678', null), /six digits/);
});

test('delivery skips ineligible accounts without spending budget', async () => {
  const sent = [],
    events = [];
  let budget = 0;
  const delivery = createChallengeDelivery({
    mailer: { send: async (m) => (sent.push(m), { providerId: null }) },
    appOrigin: null,
    issue: async () => null,
    reserveBudget: async () => (budget++, true),
    log: (e) => events.push(e),
  });
  assert.equal(await delivery.deliver('verify', 'a@example.org'), 'skipped');
  assert.equal(budget, 0);
  assert.equal(sent.length, 0);
  assert.deepEqual(events, []);
});

test('delivery sends issued codes until the daily budget is exhausted', async () => {
  const sent = [],
    events = [],
    issued = [];
  let remaining = 1;
  const delivery = createChallengeDelivery({
    mailer: { send: async (m) => (sent.push(m), { providerId: 'id' }) },
    appOrigin: 'https://pilot.example.org',
    issue: async (kind, email) => (issued.push([kind, email]), '246813'),
    reserveBudget: async () => remaining-- > 0,
    log: (e) => events.push(e),
  });
  assert.equal(await delivery.deliver('reset', 'a@example.org'), 'sent');
  assert.equal(await delivery.deliver('verify', 'a@example.org'), 'budget');
  assert.deepEqual(issued, [
    ['reset', 'a@example.org'],
    ['verify', 'a@example.org'],
  ]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Your Ovi password reset code');
  assert.match(sent[0].text, /246813/);
  assert.deepEqual(events, ['RESET_SENT', 'DAILY_BUDGET_EXHAUSTED']);
});

test('background work reports only safe failure codes', async () => {
  const events = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  inBackground(
    async () => {
      throw new EmailDeliveryError('PROVIDER_REJECTED', 403);
    },
    (e) => events.push(e),
  );
  inBackground(
    async () => {
      throw new Error('connection string mongodb+srv://user:secret@host');
    },
    (e) => events.push(e),
  );
  inBackground(
    async () => 'ok',
    (e) => events.push(e),
  );
  await settle();
  assert.deepEqual(events, [
    'Email delivery failed: PROVIDER_REJECTED (403)',
    'UNEXPECTED_FAILURE',
  ]);
});

test('daily budget key is the UTC calendar day', () => {
  assert.equal(budgetDay(new Date('2026-12-16T23:59:59+05:30')), '2026-12-16');
  assert.equal(budgetDay(new Date('2026-12-17T03:00:00+05:30')), '2026-12-16');
  assert.equal(budgetDay(new Date('2026-12-17T06:00:00+05:30')), '2026-12-17');
});

const sampleCodes = Array.from({ length: 10 }, (_, i) => 'ABCD-EFGH-' + 'JKLMNPQRST'[i].repeat(4));

test('recovery code emails list every code with a keep-private warning', () => {
  const m = recoveryCodesEmail(
    'a@example.org',
    sampleCodes,
    new Date('2026-12-24T10:15:00Z'),
    'https://pilot.example.org',
  );
  assert.equal(m.to, 'a@example.org');
  assert.equal(m.subject, 'Your Ovi recovery codes');
  for (const code of sampleCodes) {
    assert.ok(m.text.includes(code), code);
    assert.ok(m.html.includes('<li>' + code + '</li>'), code);
  }
  assert.match(m.text, /2026-12-24 10:15 UTC/);
  assert.match(m.text, /at https:\/\/pilot\.example\.org/);
  assert.match(m.text, /Keep this email private/);
  assert.throws(() => recoveryCodesEmail('a@example.org', [], new Date(), null));
  assert.throws(() =>
    recoveryCodesEmail('a@example.org', ['<script>-EFGH-JKLM'], new Date(), null),
  );
});

test('recovery code delivery spends budget and sends in the background', async () => {
  const sent = [],
    events = [];
  let remaining = 1;
  const delivery = createChallengeDelivery({
    mailer: { send: async (m) => (sent.push(m), { providerId: 'id' }) },
    appOrigin: null,
    issue: async () => null,
    reserveBudget: async () => remaining-- > 0,
    log: (e) => events.push(e),
  });
  assert.equal(await delivery.recoveryCodes('a@example.org', sampleCodes, new Date()), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, 'Your Ovi recovery codes');
  assert.equal(await delivery.recoveryCodes('a@example.org', sampleCodes, new Date()), false);
  assert.equal(sent.length, 1);
  assert.deepEqual(events, ['RECOVERY_CODES_SENT', 'DAILY_BUDGET_EXHAUSTED']);
});
