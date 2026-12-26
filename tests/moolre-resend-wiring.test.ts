import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildMoolreCollectionHeaders,
  buildMoolreInitiatePayload,
  buildMoolrePrivateHeaders,
  buildMoolreStatusPayload,
  checkMoolrePrivateAccountStatus,
  detectMoolreNeedsOtp,
  parseMoolreTxStatus,
} from '../supabase/functions/_shared/moolre-client.ts';
import {
  checkResendHealth,
  resolveResendFrom,
  sendResend,
} from '../supabase/functions/_shared/mailer.ts';
import {
  extractMnotifySenderStatus,
  getMnotifySmsBalance,
  registerMnotifySenderId,
  sendMnotifySms,
} from '../supabase/functions/_shared/mnotify.ts';

test('Moolre client strictly separates X-API-PUBKEY (collections/status) from X-API-KEY (private ops)', () => {
  const pubHeaders = buildMoolreCollectionHeaders({ apiUser: 'cekb_user', publicKey: 'pub_123' });
  assert.equal(pubHeaders['X-API-USER'], 'cekb_user');
  assert.equal(pubHeaders['X-API-PUBKEY'], 'pub_123');
  assert.equal('X-API-KEY' in pubHeaders, false);

  const privHeaders = buildMoolrePrivateHeaders({ apiUser: 'cekb_user', privateKey: 'priv_999' });
  assert.equal(privHeaders['X-API-USER'], 'cekb_user');
  assert.equal(privHeaders['X-API-KEY'], 'priv_999');
  assert.equal('X-API-PUBKEY' in privHeaders, false);
});

test('Moolre collection and status payloads match official API schema and TP14 OTP detection', () => {
  const initBody = buildMoolreInitiatePayload({
    accountNumber: '1000012345',
    channelCode: '13',
    payer: '0241234567',
    amount: 550,
    externalRef: 'CEKB-2026-11-ABC',
    reference: 'CEKB Subscription',
  });
  assert.equal(initBody.type, 1);
  assert.equal(initBody.channel, 13);
  assert.equal(initBody.currency, 'GHS');
  assert.equal(initBody.accountnumber, '1000012345');
  assert.equal(initBody.externalref, 'CEKB-2026-11-ABC');

  const statusBody = buildMoolreStatusPayload('CEKB-2026-11-ABC', '1000012345');
  assert.deepEqual(statusBody, {
    type: 1,
    idtype: '1',
    id: 'CEKB-2026-11-ABC',
    accountnumber: '1000012345',
  });

  assert.equal(detectMoolreNeedsOtp({ status: 1, code: 'TP14', message: 'OTP sent' }, 'MTN'), true);
  assert.equal(detectMoolreNeedsOtp({ status: 1, code: 'TP01', message: 'Prompt sent' }, 'MTN'), false);
  assert.equal(parseMoolreTxStatus({ data: { txstatus: 1 } }), 'paid');
  assert.equal(parseMoolreTxStatus({ data: { txstatus: 2 } }), 'failed');
  assert.equal(parseMoolreTxStatus({ data: { txstatus: 0 } }), 'pending');
});

test('Moolre private account status check uses X-API-KEY header on /open/account/status', async () => {
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  const mockFetch = (async (url: string | URL, init?: RequestInit) => {
    capturedUrl = String(url);
    capturedHeaders = (init?.headers || {}) as Record<string, string>;
    return new Response(JSON.stringify({ status: 1, message: 'OK', data: { balance: 1250.5 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const res = await checkMoolrePrivateAccountStatus(
    {
      apiUser: 'cekb_user',
      publicKey: 'pub_abc',
      privateKey: 'priv_xyz',
      accountNumber: '1000012345',
      webhookSecret: '',
    },
    mockFetch,
  );

  assert.equal(res.ok, true);
  assert.equal(res.balance, 1250.5);
  assert.equal(capturedUrl, 'https://api.moolre.com/open/account/status');
  assert.equal(capturedHeaders['X-API-KEY'], 'priv_xyz');
  assert.equal(capturedHeaders['X-API-USER'], 'cekb_user');
});

test('mNotify BMS SMS gateway registers Sender IDs with spaces, checks balance, and sends quick SMS', async () => {
  const calls: Array<{ url: string; method: string; body: any }> = [];
  const mockFetch = (async (url: string | URL, init?: RequestInit) => {
    const parsedUrl = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: parsedUrl, method: init?.method || 'GET', body });
    if (parsedUrl.includes('/senderid/status')) {
      return new Response(
        JSON.stringify({ status: 'error', message: 'Sender ID not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (parsedUrl.includes('/senderid/register')) {
      return new Response(
        JSON.stringify({
          status: 'success',
          code: '1000',
          message: 'Sender ID submitted successfully',
          summary: { sender_name: 'GCYC MKC', status: 'Pending' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (parsedUrl.includes('/balance/sms')) {
      return new Response(
        JSON.stringify({ status: 'success', balance: 250, bonus: 10 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        status: 'success',
        code: '2000',
        summary: {
          _id: 'cmp_001',
          numbers_sent: ['0241234567'],
          credit_used: 1,
          credit_left: 249,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const reg = await registerMnotifySenderId(
    'GCYC MKC',
    'Weekly service reminders and church attendance notifications.',
    { apiKey: 'mnotify_test_key', fetchImpl: mockFetch },
  );
  assert.equal(reg.ok, true);
  assert.equal(reg.payload?.provider, 'mnotify');
  assert.equal(reg.payload?.code, '1000');
  assert.equal(reg.payload?.summary?.status, 'Pending');
  assert.match(calls[0].url, /api\.mnotify\.com\/api\/senderid\/status\?key=mnotify_test_key/);
  assert.deepEqual(calls[0].body, { sender_name: 'GCYC MKC' });
  assert.match(calls[1].url, /api\.mnotify\.com\/api\/senderid\/register\?key=mnotify_test_key/);
  assert.deepEqual(calls[1].body, {
    sender_name: 'GCYC MKC',
    purpose: 'Weekly service reminders and church attendance notifications.',
  });

  const bal = await getMnotifySmsBalance({ apiKey: 'mnotify_test_key', fetchImpl: mockFetch });
  assert.equal(bal.ok, true);
  assert.equal(bal.payload?.balance, 250);
  assert.equal(bal.payload?.bonus, 10);

  const sent = await sendMnotifySms(['0241234567'], 'GCYC MKC', 'Service begins at 8am', {
    apiKey: 'mnotify_test_key',
    fetchImpl: mockFetch,
  });
  assert.equal(sent.accepted, 1);
  assert.equal(sent.failed, 0);
  assert.equal(sent.campaignIds[0], 'cmp_001');
  assert.equal(sent.creditsUsed, 1);
  assert.equal(sent.creditsLeft, 249);
});

test('mNotify BMS registerMnotifySenderId detects already-approved Sender IDs and handles already-registered errors', async () => {
  // Case 1: Sender ID is already Approved on mNotify BMS — must return immediately without re-registering.
  const approvedCalls: string[] = [];
  const approvedFetch = (async (url: string | URL) => {
    const parsedUrl = String(url);
    approvedCalls.push(parsedUrl);
    if (parsedUrl.includes('/senderid/status')) {
      return new Response(
        JSON.stringify({
          status: 'success',
          code: '2000',
          summary: { sender_name: 'GCYC MKC', status: 'Approved' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected call to ${parsedUrl}`);
  }) as typeof fetch;

  const alreadyApproved = await registerMnotifySenderId(
    'GCYC MKC',
    'Weekly service reminders.',
    { apiKey: 'mnotify_test_key', fetchImpl: approvedFetch },
  );
  assert.equal(alreadyApproved.ok, true);
  assert.equal(alreadyApproved.payload?.summary?.status, 'Approved');
  assert.equal(approvedCalls.length, 1);
  assert.match(approvedCalls[0], /\/senderid\/status/);

  // Case 2: Initial status check says "Not Approved", register says "already registered", re-check returns "Approved".
  let statusCheckCount = 0;
  const fallbackCalls: string[] = [];
  const fallbackFetch = (async (url: string | URL) => {
    const parsedUrl = String(url);
    fallbackCalls.push(parsedUrl);
    if (parsedUrl.includes('/senderid/status')) {
      statusCheckCount += 1;
      if (statusCheckCount === 1) {
        return new Response(
          JSON.stringify({
            status: 'success',
            code: '2000',
            summary: { sender_name: 'GCYC MKC', status: 'Not Approved' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          status: 'success',
          code: '2000',
          summary: { sender_name: 'GCYC MKC', status: 'Approved' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({ status: 'error', message: 'Sender name already registered' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const recovered = await registerMnotifySenderId(
    'GCYC MKC',
    'Weekly service reminders.',
    { apiKey: 'mnotify_test_key', fetchImpl: fallbackFetch },
  );
  assert.equal(recovered.ok, true);
  assert.equal(recovered.payload?.summary?.status, 'Approved');
  assert.equal(fallbackCalls.length, 3);
  assert.match(fallbackCalls[0], /\/senderid\/status/);
  assert.match(fallbackCalls[1], /\/senderid\/register/);
  assert.match(fallbackCalls[2], /\/senderid\/status/);

  assert.equal(extractMnotifySenderStatus({ summary: { status: 'Approved' } }), 'verified');
  assert.equal(extractMnotifySenderStatus({ summary: [{ status: 'Active' }] }), 'verified');
  assert.equal(extractMnotifySenderStatus({ summary: { status: 'Pending' } }), 'submitted');
  assert.equal(extractMnotifySenderStatus({ summary: { status: 'Not Approved' } }), 'rejected');
  assert.equal(extractMnotifySenderStatus({ summary: { status: 'Inactive' } }), 'rejected');
});

test('Resend mailer uses church fromName over verified email address, defaults system alerts to Gracecity Youth Church, sanitizes headers, and checks health', async () => {
  const prevKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.RESEND_FROM_EMAIL;
  try {
    process.env.RESEND_API_KEY = 're_test_key_123';
    process.env.RESEND_FROM_EMAIL = 'Gracecity Youth Church <noreply@example.org>';

    assert.equal(resolveResendFrom(), 'Gracecity Youth Church <noreply@example.org>');
    // Explicit church/system fromName overrides the display name while keeping the verified email address.
    assert.equal(resolveResendFrom({ fromName: 'GCYC MAKARIOS' }), 'GCYC MAKARIOS <noreply@example.org>');
    // Header-injection characters are stripped from display names.
    assert.equal(
      resolveResendFrom({ fromName: 'GCYC\r\n"Evil" <boss@evil.com>' }),
      '"GCYC Evil boss@evil.com" <noreply@example.org>',
    );

    // Special RFC 5322 characters like commas or parentheses are safely quoted.
    assert.equal(
      resolveResendFrom({ fromName: 'GCYC (Accra, West)' }),
      '"GCYC (Accra, West)" <noreply@example.org>',
    );

    // Without RESEND_FROM_EMAIL, system default is Gracecity Youth Church.
    delete process.env.RESEND_FROM_EMAIL;
    assert.equal(resolveResendFrom(), 'Gracecity Youth Church <support@gcycattendance.online>');

    // When RESEND_FROM_EMAIL is a bare email address, optional fromName formats it.
    process.env.RESEND_FROM_EMAIL = 'noreply@example.org';
    assert.equal(resolveResendFrom(), 'noreply@example.org');
    assert.equal(resolveResendFrom({ fromName: 'GCYC MAKARIOS' }), 'GCYC MAKARIOS <noreply@example.org>');

    process.env.RESEND_FROM_EMAIL = 'Gracecity Youth Church <noreply@example.org>';

    let sentPayload: any = null;
    const mockFetch = (async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith('/domains')) {
        return new Response(JSON.stringify({ data: [{ name: 'example.org', status: 'verified' }] }), { status: 200 });
      }
      sentPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({ id: 'email_abc' }), { status: 200 });
    }) as typeof fetch;

    const mailRes = await sendResend(
      {
        to: 'pastor@example.org',
        fromName: 'GCYC MAKARIOS',
        subject: 'Receipt\r\nBcc: attacker@evil.com',
        html: '<p>Paid</p>',
      },
      mockFetch,
    );
    assert.equal(mailRes.ok, true);
    assert.equal(mailRes.via, 'resend');
    assert.equal(mailRes.id, 'email_abc');
    assert.equal(sentPayload.from, 'GCYC MAKARIOS <noreply@example.org>');
    assert.equal(sentPayload.subject.includes('\r'), false);
    assert.equal(sentPayload.subject.includes('\n'), false);

    const health = await checkResendHealth(mockFetch);
    assert.equal(health.ok, true);
    assert.deepEqual(health.domains, ['example.org (verified)']);

    const verifySrc = fs.readFileSync(path.resolve('supabase/functions/verify-email/index.ts'), 'utf8');
    assert.equal(verifySrc.includes('lovable.app'), false, 'verify-email must not reference lovable.app');
    assert.match(verifySrc, /fromName:\s*'Gracecity Youth Church'/);
    assert.match(verifySrc, /replace\(\/\^http:\\\/\\\/\/i,\s*'https:\/\/'\)/);
    assert.match(verifySrc, /email_verified:\s*true/);
    assert.match(verifySrc, /https:\/\/www\.gcycattendance\.online/);

    const attSrc = fs.readFileSync(path.resolve('supabase/functions/send-attendance-email/index.ts'), 'utf8');
    assert.match(attSrc, /fromName:\s*String\(memberRow\.church_name/);

    const qrSrc = fs.readFileSync(path.resolve('supabase/functions/send-qr-passes/index.ts'), 'utf8');
    assert.match(qrSrc, /fromName:\s*String\(r\.church/);

    const usherSrc = fs.readFileSync(path.resolve('supabase/functions/usher-welcome/index.ts'), 'utf8');
    assert.match(usherSrc, /fromName:\s*String\(usher\.church_name/);

    const paySrc = fs.readFileSync(path.resolve('supabase/functions/moolre-payments/index.ts'), 'utf8');
    assert.match(paySrc, /fromName:\s*String\(tx\.church_name/);

    const resetSrc = fs.readFileSync(path.resolve('supabase/functions/password-reset/index.ts'), 'utf8');
    assert.match(resetSrc, /fromName:\s*'Gracecity Youth Church'/);
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = prevFrom;
  }
});

test('Environment placeholders and edge functions keep all Moolre and Resend secrets strictly server-side', () => {
  const envExample = fs.readFileSync(path.resolve('.env.example'), 'utf8');
  for (const secretName of [
    'MOOLRE_API_USER=',
    'MOOLRE_PUBLIC_KEY=',
    'MOOLRE_PRIVATE_KEY=',
    'MOOLRE_ACCOUNT_NUMBER=',
    'MOOLRE_WEBHOOK_SECRET=',
    'MNOTIFY_API_KEY=',
    'RESEND_API_KEY=',
    'RESEND_FROM_EMAIL=',
  ]) {
    assert.ok(envExample.includes(secretName), `Missing ${secretName} in .env.example`);
    assert.equal(envExample.includes(`VITE_${secretName}`), false, `Secret ${secretName} must never be VITE_-prefixed`);
  }
  assert.equal(envExample.includes('MOOLRE_SMS_API_KEY'), false, 'MOOLRE_SMS_API_KEY must be removed');

  const moolrePaymentsSrc = fs.readFileSync(path.resolve('supabase/functions/moolre-payments/index.ts'), 'utf8');
  assert.match(moolrePaymentsSrc, /buildMoolreCollectionHeaders/);
  assert.match(moolrePaymentsSrc, /buildMoolreStatusPayload/);
  assert.match(moolrePaymentsSrc, /detectMoolreNeedsOtp/);
});
