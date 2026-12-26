// Unified SMS gateway for Edge Functions — mNotify BMS (Bulk Messaging Service).
// Official API docs: https://developer.bms.africa/openapi14.yaml
// Server secret required: MNOTIFY_API_KEY (Supabase Edge Function Secret).

export const MNOTIFY_API_URL = 'https://api.mnotify.com/api';
export const MNOTIFY_SMS_URL = `${MNOTIFY_API_URL}/sms/quick`;
const RECIPIENTS_PER_REQUEST = 100;

export interface AdminSmsResult {
  accepted: number;
  acceptedRecipients: string[];
  failed: number;
  creditsUsed: number;
  creditsLeft: number | null;
  campaignIds: string[];
  error: string | null;
}

export interface MnotifyResult {
  ok: boolean;
  payload: Record<string, any> | null;
  error: string | null;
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

export function getMnotifyApiKey(overrideKey?: string): string {
  return (overrideKey ?? readEnv('MNOTIFY_API_KEY')).trim();
}

export function getActiveSmsProvider(): 'mnotify' | 'unconfigured' {
  return getMnotifyApiKey() ? 'mnotify' : 'unconfigured';
}

function asCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : 0;
}

function normalizeGhanaNumber(value: unknown): string {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.startsWith('233') && digits.length === 12 ? `0${digits.slice(3)}` : digits;
}

function providerErrorText(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 240);
  if (Array.isArray(value)) {
    const messages = value.map(providerErrorText).filter((message): message is string => !!message);
    return messages.length ? messages.join('; ').slice(0, 240) : null;
  }
  if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    for (const key of ['message', 'error', 'description', 'details']) {
      const message = providerErrorText(fields[key]);
      if (message) return message;
    }
  }
  return null;
}

async function requestMnotify(
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MnotifyResult> {
  const apiKey = getMnotifyApiKey(options.apiKey);
  const fetchImpl = options.fetchImpl || fetch;
  if (!apiKey) {
    return {
      ok: false,
      payload: null,
      error: 'MNOTIFY_API_KEY is not configured in Supabase Edge Function Secrets.',
    };
  }
  const url = new URL(`${MNOTIFY_API_URL}${path}`);
  url.searchParams.set('key', apiKey);
  try {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, any> | null;
    const statusOk =
      response.ok &&
      (String(payload?.status || '').toLowerCase() === 'success' ||
        String(payload?.code || '') === '2000');
    if (!statusOk) {
      const message =
        providerErrorText(payload?.message) ||
        providerErrorText(payload?.error) ||
        providerErrorText(payload?.errors);
      return {
        ok: false,
        payload,
        error:
          message ||
          `mNotify BMS request failed (HTTP ${response.status}${payload?.code ? `, code ${String(payload.code).slice(0, 30)}` : ''}).`,
      };
    }
    return {
      ok: true,
      payload: {
        ...payload,
        provider: 'mnotify',
        code: payload?.code != null ? String(payload.code) : null,
        message: typeof payload?.message === 'string' ? payload.message : null,
      },
      error: null,
    };
  } catch {
    return { ok: false, payload: null, error: 'Could not connect to mNotify BMS API.' };
  }
}

export function extractMnotifySenderStatus(
  payload: Record<string, any> | null,
): 'submitted' | 'verified' | 'rejected' | null {
  const summaryItem = Array.isArray(payload?.summary) ? payload.summary[0] : payload?.summary;
  const raw = String(
    summaryItem?.status ||
      summaryItem?.['sender status'] ||
      summaryItem?.sender_status ||
      payload?.data?.status ||
      '',
  ).toLowerCase();
  if (!raw) return null;
  if (
    raw.includes('reject') ||
    raw.includes('declin') ||
    /\b(?:not\s+|un|dis)(?:approv|verif)/.test(raw) ||
    /\binactive\b/.test(raw)
  ) {
    return 'rejected';
  }
  if (raw.includes('approv') || raw.includes('verif') || /\bactive\b/.test(raw)) {
    return 'verified';
  }
  if (raw.includes('pending') || raw.includes('submit') || raw.includes('review')) {
    return 'submitted';
  }
  return null;
}

export async function registerMnotifySenderId(
  senderName: string,
  purpose: string,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MnotifyResult> {
  const cleanName = String(senderName || '').trim().replace(/\s+/g, ' ');
  if (!/^[A-Za-z0-9 ]{1,11}$/.test(cleanName)) {
    return {
      ok: false,
      payload: null,
      error: 'Sender ID must be 1–11 characters (letters, numbers, and spaces allowed).',
    };
  }

  // First check whether this Sender ID already exists in the mNotify BMS account
  // (https://app.bms.africa/ — e.g. already Approved or Pending review).
  const existing = await getMnotifySenderIdStatus(cleanName, options);
  if (existing.ok) {
    const existingStatus = extractMnotifySenderStatus(existing.payload);
    if (existingStatus === 'verified' || existingStatus === 'submitted') {
      return existing;
    }
  }

  const registered = await requestMnotify(
    '/senderid/register',
    'POST',
    { sender_name: cleanName, purpose: String(purpose || '').trim() },
    options,
  );

  // If mNotify BMS reports the name already exists, re-check its real status.
  if (!registered.ok && /exist|already|duplicate|registered/i.test(registered.error || '')) {
    const recheck = await getMnotifySenderIdStatus(cleanName, options);
    if (recheck.ok && extractMnotifySenderStatus(recheck.payload)) {
      return recheck;
    }
  }

  return registered;
}

export async function getMnotifySenderIdStatus(
  senderName: string,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MnotifyResult> {
  return requestMnotify(
    '/senderid/status',
    'POST',
    { sender_name: String(senderName || '').trim() },
    options,
  );
}

export async function getMnotifySmsBalance(
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MnotifyResult> {
  return requestMnotify('/balance/sms', 'GET', undefined, options);
}

export async function getMnotifyCampaignReport(
  campaignId: string,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MnotifyResult> {
  return requestMnotify(`/campaign/${encodeURIComponent(campaignId)}`, 'GET', undefined, options);
}

export async function sendMnotifySms(
  recipients: string[],
  sender: string,
  message: string,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<AdminSmsResult> {
  const apiKey = getMnotifyApiKey(options.apiKey);
  const fetchImpl = options.fetchImpl || fetch;
  if (!apiKey) {
    return {
      accepted: 0,
      acceptedRecipients: [],
      failed: recipients.length,
      creditsUsed: 0,
      creditsLeft: null,
      campaignIds: [],
      error: 'Configure MNOTIFY_API_KEY in Supabase Edge Function Secrets before sending SMS.',
    };
  }

  const result: AdminSmsResult = {
    accepted: 0,
    acceptedRecipients: [],
    failed: 0,
    creditsUsed: 0,
    creditsLeft: null,
    campaignIds: [],
    error: null,
  };

  for (let i = 0; i < recipients.length; i += RECIPIENTS_PER_REQUEST) {
    const batch = recipients.slice(i, i + RECIPIENTS_PER_REQUEST);
    const url = new URL(MNOTIFY_SMS_URL);
    url.searchParams.set('key', apiKey);

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          recipient: batch,
          sender: String(sender || '').trim().slice(0, 11),
          message,
          is_schedule: false,
          schedule_date: '',
        }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      result.failed += batch.length;
      result.error = 'Could not connect to mNotify BMS API. Please try again.';
      continue;
    }

    const payload = (await response.json().catch(() => null)) as Record<string, any> | null;
    const summary = payload?.summary || {};
    const acceptedNumbers = Array.isArray(summary.numbers_sent)
      ? new Set(summary.numbers_sent.map(normalizeGhanaNumber))
      : null;
    const providerAccepted =
      response.ok &&
      String(payload?.status || '').toLowerCase() === 'success' &&
      String(payload?.code || '') === '2000';

    if (providerAccepted) {
      const rejected = asCount(summary.total_rejected);
      const accepted = acceptedNumbers
        ? batch.filter((number) => acceptedNumbers.has(normalizeGhanaNumber(number))).length
        : summary.total_sent !== undefined
          ? Math.min(batch.length, asCount(summary.total_sent))
          : Math.max(0, batch.length - rejected);
      result.accepted += accepted;
      if (acceptedNumbers) {
        result.acceptedRecipients.push(
          ...batch.filter((number) => acceptedNumbers.has(normalizeGhanaNumber(number))),
        );
      } else {
        result.acceptedRecipients.push(...batch.slice(0, accepted));
      }
      result.failed += batch.length - accepted;
      result.creditsUsed += asCount(summary.credit_used);
      if (summary.credit_left !== undefined) result.creditsLeft = asCount(summary.credit_left);
      if (summary._id) result.campaignIds.push(String(summary._id).slice(0, 100));
      if (batch.length !== accepted && !result.error) {
        result.error = 'mNotify BMS rejected one or more recipient numbers.';
      }
    } else {
      result.failed += batch.length;
      const providerMessage =
        providerErrorText(payload?.message) ||
        providerErrorText(payload?.error) ||
        providerErrorText(payload?.errors) ||
        providerErrorText(payload?.summary);
      result.error =
        providerMessage ||
        `mNotify BMS rejected the SMS request (HTTP ${response.status}${payload?.code ? `, code ${String(payload.code).slice(0, 30)}` : ''}).`;
    }
  }

  return result;
}

export async function sendMnotifyMessage(
  recipients: string[],
  sender: string,
  message: string,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<AdminSmsResult> {
  return sendMnotifySms(recipients, sender, message, options);
}
