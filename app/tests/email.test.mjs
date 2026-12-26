import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EmailDeliveryError,
  budgetDay,
  challengeEmail,
  createChallengeDelivery,
  createInvitationMail,
  createMailer,
  emailConfig,
  inBackground,
  invitationEmail,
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

const inviteToken = 'Qa0-_'.repeat(8) + 'xyz';
const invitation = (over = {}) => ({
  to: 'meera@example.org',
  inviterName: 'Asha Sharma',
  circleName: 'Sharma family',
  role: 'FAMILY_MEMBER',
  token: inviteToken,
  expiresAt: new Date('2026-12-29T10:15:00Z'),
  appOrigin: 'https://ovi.example',
  ...over,
});

test('an invitation email names the inviter and the circle, and carries the link and the code', () => {
  const message = invitationEmail(invitation());
  assert.equal(message.to, 'meera@example.org');
  assert.equal(message.subject, 'Asha Sharma invited you to a care circle on Ovi');
  assert.match(
    message.text,
    /^Asha Sharma invited you to join the care circle “Sharma family” on Ovi as a family member\./,
  );
  // The link keeps the code in the fragment; the code is also given to type.
  const link = 'https://ovi.example/#invite=' + inviteToken;
  assert.ok(message.text.includes('Open this link to join:\n' + link + '\n'));
  assert.ok(message.text.includes('enter this code:\n' + inviteToken + '\n'));
  assert.ok(message.html.includes('<a href="' + link + '"'));
  assert.ok(message.html.includes(inviteToken + '</p>'));
  // It says which address it works for and when it ends.
  assert.match(
    message.text,
    /only for an Ovi account with this email address \(meera@example\.org\)/,
  );
  assert.match(message.text, /expires on 2026-12-29\./);
  assert.match(message.text, /you can ignore this email\./);
});

test('an invitation email shows the inviter by display name only, and nobody else', () => {
  const message = invitationEmail(invitation());
  for (const body of [message.subject, message.text, message.html]) {
    // One address in the whole message: the person it is for. No inviter address, no other
    // invited person, no member.
    assert.deepEqual(
      [...new Set(body.match(/[\w.+-]+@[\w.-]+\.\w+/g) ?? [])].filter(
        (x) => x !== 'meera@example.org',
      ),
      [],
    );
    assert.doesNotMatch(body, /allerg|medic|diagnos|condition|blood/i);
  }
});

test('invitation emails say each role in plain words', () => {
  assert.match(invitationEmail(invitation({ role: 'CAREGIVER' })).text, /on Ovi as a caregiver\./);
  assert.match(
    invitationEmail(invitation({ role: 'CARE_RECIPIENT' })).text,
    /on Ovi as the person receiving care\./,
  );
  // An unknown role is left out, not printed raw.
  const odd = invitationEmail(invitation({ role: 'SOMETHING_NEW' })).text;
  assert.match(odd, /“Sharma family” on Ovi\.\n/);
  assert.doesNotMatch(odd, /SOMETHING_NEW/);
});

test('without a public address the invitation email gives the code alone', () => {
  const message = invitationEmail(invitation({ appOrigin: null }));
  assert.doesNotMatch(message.text, /https?:/);
  assert.doesNotMatch(message.html, /<a /);
  assert.ok(message.text.includes('enter this code:\n' + inviteToken + '\n'));
});

test('names typed by people cannot add markup, lines or headers to an invitation email', () => {
  const message = invitationEmail(
    invitation({
      inviterName: 'Asha\r\nBcc: thief@example.org <script>alert(1)</script>',
      circleName: '<img src=x onerror=alert(1)> & "family"',
    }),
  );
  assert.doesNotMatch(message.subject, /[\r\n]/);
  assert.ok(message.subject.length <= 120);
  assert.doesNotMatch(message.html, /<script|<img/);
  assert.ok(message.html.includes('&lt;script&gt;'));
  assert.ok(message.html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;family&quot;'));
  // The first line of the text is still one line.
  assert.equal(message.text.split('\n')[0].includes('Bcc: thief@example.org'), true);
  assert.equal(message.text.split('\n')[1], '');
  // A missing name does not leave a hole.
  assert.match(invitationEmail(invitation({ inviterName: ' ' })).text, /^Someone invited you/);
  assert.match(invitationEmail(invitation({ circleName: '' })).text, /join a care circle on Ovi/);
});

test('an invitation email is never built around a malformed code', () => {
  assert.throws(() => invitationEmail(invitation({ token: 'short' })), /43 characters/);
  assert.throws(() => invitationEmail(invitation({ token: inviteToken + '"' })), /43 characters/);
});

test('each invitation is sent as its own email, with an outcome per address', async () => {
  const sent = [],
    events = [];
  let budget = 2;
  const mail = createInvitationMail({
    mailer: {
      async send(message) {
        if (message.to === 'refused@example.org')
          throw new EmailDeliveryError('PROVIDER_REJECTED', 422);
        if (message.to === 'broken@example.org') throw new Error('socket closed: secret detail');
        sent.push(message);
        return { providerId: 'msg' };
      },
    },
    reserveBudget: async () => budget-- > 0,
    log: (event) => events.push(event),
  });
  const first = await mail.send([
    invitationEmail(invitation({ to: 'one@example.org' })),
    invitationEmail(invitation({ to: 'refused@example.org' })),
    invitationEmail(invitation({ to: 'three@example.org' })),
  ]);
  // Outcomes come back in the order of the messages.
  assert.deepEqual(first, ['SENT', 'SEND_FAILED', 'DAILY_LIMIT']);
  // One recipient per message: nobody sees who else was invited.
  assert.deepEqual(
    sent.map((message) => message.to),
    ['one@example.org'],
  );
  assert.ok(!sent[0].text.includes('three@example.org') && !sent[0].html.includes('refused@'));
  budget = 5;
  assert.deepEqual(await mail.send([invitationEmail(invitation({ to: 'broken@example.org' }))]), [
    'SEND_FAILED',
  ]);
  assert.deepEqual(await mail.send([]), []);
  // The log gets fixed words only: no address and no provider detail.
  assert.deepEqual(events.sort(), [
    'DAILY_BUDGET_EXHAUSTED',
    'Email delivery failed: PROVIDER_REJECTED (422)',
    'INVITATION_SENT',
    'UNEXPECTED_FAILURE',
  ]);
});

test('sending never rejects, even when the budget itself cannot be read', async () => {
  const mail = createInvitationMail({
    mailer: { send: async () => ({ providerId: null }) },
    reserveBudget: async () => {
      throw new Error('database unavailable');
    },
    log: () => {},
  });
  assert.deepEqual(await mail.send([invitationEmail(invitation())]), ['SEND_FAILED']);
});
