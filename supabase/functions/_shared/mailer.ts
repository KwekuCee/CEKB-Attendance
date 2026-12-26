// Unified outgoing mail: Resend primary (RESEND_API_KEY + optional RESEND_FROM_EMAIL),
// optional Gmail fallback only when GOOGLE_MAIL_API_KEY is configured.

import { sendGmail, type GmailAttachment } from './gmail.ts';

export interface SendMailOptions {
  to: string | string[];
  subject: string;
  html: string;
  fromName?: string;
  /** Full sender, e.g. 'GCYC Developer <developer@gcycattendance.online>'. */
  from?: string;
  replyTo?: string;
  attachments?: GmailAttachment[];
}

export interface SendMailResult {
  ok: boolean;
  via?: 'resend' | 'gmail';
  id?: string;
  error?: string;
  status?: number;
}

export const SYSTEM_SENDER_NAME = 'Gracecity Youth Church';
const DEFAULT_MAIL_ADDRESS = 'support@gcycattendance.online';
const DEFAULT_MAIL_FROM = `${SYSTEM_SENDER_NAME} <${DEFAULT_MAIL_ADDRESS}>`;
const DEFAULT_REPLY_TO = DEFAULT_MAIL_ADDRESS;
export const MAIL_LOGO_URL = 'https://www.gcycattendance.online/icon-512.png';
const FONT_HEAD = "'Sora','Segoe UI',Helvetica,Arial,sans-serif";
const FONT_BODY = "'Manrope','Segoe UI',Helvetica,Arial,sans-serif";

function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function readEnv(name: string): string {
  try {
    if (typeof (globalThis as any).Deno?.env?.get === 'function') {
      return String((globalThis as any).Deno.env.get(name) || '').trim();
    }
  } catch {
    // ignore
  }
  try {
    if (typeof process !== 'undefined' && process.env) {
      return String(process.env[name] || '').trim();
    }
  } catch {
    // ignore
  }
  return '';
}

function sanitizeDisplayName(value: string): string {
  return String(value || '')
    .replace(/[\r\n"\\<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function extractEmailAddress(fromHeader: string): string {
  const clean = sanitizeHeaderValue(fromHeader);
  const match = clean.match(/<([^>]+)>/);
  const candidate = (match ? match[1] : clean).trim();
  return candidate.includes('@') ? candidate : '';
}

function formatFromAddress(displayName: string, email: string): string {
  const safeName = sanitizeDisplayName(displayName);
  const safeEmail = sanitizeHeaderValue(email);
  if (!safeName) return safeEmail;
  const needsQuotes = /[^A-Za-z0-9 _.'-]/.test(safeName);
  return `${needsQuotes ? `"${safeName}"` : safeName} <${safeEmail}>`;
}

function extractDisplayName(fromHeader: string): string {
  const match = sanitizeHeaderValue(fromHeader).match(/^([^<>]+)<[^>]+>$/);
  return match ? match[1].replace(/^["']|["']$/g, '').trim() : '';
}

export function resolveResendFrom(opts: Pick<SendMailOptions, 'from' | 'fromName'> = {}): string {
  if (opts.from) {
    return sanitizeHeaderValue(opts.from);
  }
  const envFrom = sanitizeHeaderValue(readEnv('RESEND_FROM_EMAIL'));
  const addr = extractEmailAddress(envFrom) || DEFAULT_MAIL_ADDRESS;
  const requestedName = sanitizeDisplayName(opts.fromName || '');
  if (requestedName) {
    return formatFromAddress(requestedName, addr);
  }
  if (envFrom) {
    return envFrom;
  }
  return DEFAULT_MAIL_FROM;
}

/** Plain-text twin of the HTML; mail providers trust messages that include one. */
export function htmlToText(html: string) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => `${label.replace(/<[^>]+>/g, '').trim()} (${href})`)
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/tr|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '·').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

/** Shared branded layout matching the app: black-to-navy header, white card, Sora headings, Manrope text, black buttons. */
function withLogo(html: string, subject = SYSTEM_SENDER_NAME, fromHeader = '') {
  if (html.includes('data-cekb-layout')) return html;
  const body = html
    .replace(/<div style="text-align:center;padding:16px 0"><img src="[^"]*icon-512\.png"[^>]*><\/div>/g, '')
    // Buttons: solid black like the app, never bright blue.
    .replace(/background:\s*#1d4ed8/gi, 'background:#000f22')
    .replace(/color:\s*#1d4ed8/gi, 'color:#1b3554')
    .replace(/<h([1-3])([^>]*)style="/gi, `<h$1$2style="font-family:${FONT_HEAD};font-weight:800;color:#000f22;`)
    .replace(/<h([1-3])(?![^>]*style=)([^>]*)>/gi, `<h$1$2 style="font-family:${FONT_HEAD};font-weight:800;color:#000f22;margin:0 0 12px">`);
  const safeTitle = subject.replace(/[<>&"]/g, '');
  const brandName = (extractDisplayName(fromHeader) || extractDisplayName(readEnv('RESEND_FROM_EMAIL')) || SYSTEM_SENDER_NAME).replace(/[<>&"]/g, '');
  const replyEmail = sanitizeHeaderValue(readEnv('RESEND_REPLY_TO') || DEFAULT_REPLY_TO);
  return `<!DOCTYPE html>
<html lang="en" dir="ltr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only">
<title>${safeTitle}</title>
<link href="https://fonts.googleapis.com/css2?family=Sora:wght@700;800&family=Manrope:wght@400;600;700&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:#eef4fb">
<div data-cekb-layout style="background:#eef4fb;padding:28px 12px;font-family:${FONT_BODY};color:#0f1b2d">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:24px;overflow:hidden;border:1px solid #d6e3f2;box-shadow:0 12px 32px rgba(0,15,34,0.08)">
<div style="background:#000f22;background-image:linear-gradient(135deg,#000f22 0%,#1b3554 60%,#3f6593 100%);padding:28px 24px;text-align:center">
<img src="${MAIL_LOGO_URL}" alt="${brandName}" width="64" height="64" style="display:inline-block;border:0;border-radius:16px;background:#ffffff;padding:6px" />
<div style="font-family:${FONT_HEAD};color:#ffffff;font-size:20px;font-weight:800;margin-top:12px;letter-spacing:-0.01em">${brandName}</div>
<div style="font-family:${FONT_BODY};color:#c0e6fd;font-size:12px;margin-top:2px">Attendance Management Portal</div>
</div>
<div style="padding:28px 26px;font-family:${FONT_BODY};font-size:15px;line-height:1.65;color:#1b2b40">${body}</div>
<div style="background:#f5f9fd;padding:16px;text-align:center;font-family:${FONT_BODY};font-size:12px;color:#5b6b80;border-top:1px solid #e3ecf6">
${brandName}<br>Questions? Reply to this email or write to <a href="mailto:${replyEmail}" style="color:#3f6593">${replyEmail}</a>
</div>
</div></div></body></html>`;
}

export async function sendResend(
  opts: SendMailOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<SendMailResult> {
  const key = readEnv('RESEND_API_KEY');
  if (!key) return { ok: false, error: 'RESEND_API_KEY not configured' };

  const from = resolveResendFrom(opts);
  const replyTo = sanitizeHeaderValue(opts.replyTo || readEnv('RESEND_REPLY_TO') || DEFAULT_REPLY_TO);
  const subject = sanitizeHeaderValue(opts.subject);

  const body: Record<string, unknown> = {
    from,
    to: (Array.isArray(opts.to) ? opts.to : [opts.to]).map((addr) => sanitizeHeaderValue(addr)).filter(Boolean),
    subject,
    html: opts.html,
    text: htmlToText(opts.html),
    reply_to: replyTo,
    headers: { 'X-Entity-Ref-ID': crypto.randomUUID() },
  };

  if (opts.attachments?.length) {
    body.attachments = opts.attachments.map((a) => ({
      filename: sanitizeHeaderValue(a.filename),
      content: a.content,
    }));
  }

  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`Resend send failed [${res.status}]: ${text}`);
      return { ok: false, error: text.slice(0, 240), status: res.status };
    }
    let id: string | undefined;
    try {
      id = JSON.parse(text)?.id;
    } catch { /* ignore */ }
    return { ok: true, via: 'resend', id };
  } catch (err) {
    console.error('Resend request error', err);
    return { ok: false, error: String(err) };
  }
}

/** Verifies that RESEND_API_KEY is valid against Resend's read-only /domains endpoint. */
export async function checkResendHealth(fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; message: string; domains?: string[] }> {
  const key = readEnv('RESEND_API_KEY');
  if (!key) return { ok: false, message: 'RESEND_API_KEY is not configured.' };
  try {
    const res = await fetchImpl('https://api.resend.com/domains', {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        message: String(payload?.message || `Resend rejected API key (HTTP ${res.status}).`).slice(0, 200),
      };
    }
    const domains = Array.isArray(payload?.data)
      ? payload.data.map((d: any) => `${d.name} (${d.status || 'unknown'})`)
      : [];
    return {
      ok: true,
      domains,
      message: domains.length
        ? `Connected to Resend (${domains.length} domain${domains.length === 1 ? '' : 's'}).`
        : 'Connected to Resend API key.',
    };
  } catch {
    return { ok: false, message: 'Could not reach Resend API.' };
  }
}

/** Sends an email through Resend, falling back to Gmail only if GOOGLE_MAIL_API_KEY is configured. */
export async function sendMail(opts: SendMailOptions): Promise<SendMailResult> {
  opts = { ...opts, html: withLogo(opts.html, opts.subject, resolveResendFrom(opts)) };
  const resend = await sendResend(opts);
  if (resend.ok) return resend;

  const hasGmail = Boolean(readEnv('GOOGLE_MAIL_API_KEY'));
  if (!hasGmail) {
    return resend;
  }

  const gmail = await sendGmail(opts);
  if (gmail.ok) return { ok: true, via: 'gmail', id: gmail.id };

  return {
    ok: false,
    error: `Resend: ${resend.error || 'unavailable'} | Gmail: ${gmail.error || 'unavailable'}`,
    status: resend.status || gmail.status,
  };
}
