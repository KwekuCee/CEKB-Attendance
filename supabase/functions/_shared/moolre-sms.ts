// Official Moolre SMS API client (server-side Edge Functions only).
// Uses X-API-VASKEY header via MOOLRE_SMS_API_KEY (or MOOLRE_VAS_KEY).
// Endpoints:
//   - Send SMS:         POST https://api.moolre.com/open/sms/send   (type: 1)
//   - Create Sender ID: POST https://api.moolre.com/open/sms/query  (type: 3)
//   - SMS Balance:      POST https://api.moolre.com/open/sms/status (type: 2)
//   - List Sender IDs:  POST https://api.moolre.com/open/sms/status (type: 7)

export const MOOLRE_SMS_SEND_URL = 'https://api.moolre.com/open/sms/send';
export const MOOLRE_SMS_QUERY_URL = 'https://api.moolre.com/open/sms/query';
export const MOOLRE_SMS_STATUS_URL = 'https://api.moolre.com/open/sms/status';
const MOOLRE_SMS_BATCH_SIZE = 100;

export interface MoolreSmsDispatchResult {
  accepted: number;
  acceptedRecipients: string[];
  failed: number;
  creditsUsed: number;
  creditsLeft: number | null;
  campaignIds: string[];
  error: string | null;
}

export interface MoolreSmsApiResult {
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

export function getMoolreSmsKey(overrideKey?: string): string {
  return (overrideKey ?? (readEnv('MOOLRE_SMS_API_KEY') || readEnv('MOOLRE_VAS_KEY'))).trim();
}

export function isMoolreSmsConfigured(overrideKey?: string): boolean {
  return getMoolreSmsKey(overrideKey).length > 0;
}

/** Converts Ghana numbers (024xxxxxxx or +23324xxxxxxx) into international 233xxxxxxxxx format for Moolre SMS. */
export function formatMoolreSmsRecipient(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 10) return `233${digits.slice(1)}`;
  if (digits.startsWith('233') && digits.length === 12) return digits;
  if (digits.length === 9) return `233${digits}`;
  return digits;
}

/** Normalizes back to local 0XXXXXXXXX for recipient-list matching in portal-db. */
function toLocalGhanaNumber(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('233') && digits.length === 12) return `0${digits.slice(3)}`;
  return digits;
}

export function buildMoolreSmsHeaders(vasKey: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-API-VASKEY': vasKey,
  };
}

/**
 * Send single or bulk SMS messages through Moolre's SMS API.
 */
export async function sendMoolreSms(
  recipients: string[],
  sender: string,
  message: string,
  options: { vasKey?: string; network?: string; fetchImpl?: typeof fetch } = {},
): Promise<MoolreSmsDispatchResult> {
  const vasKey = getMoolreSmsKey(options.vasKey);
  const fetchImpl = options.fetchImpl || fetch;

  if (!vasKey) {
    return {
      accepted: 0,
      acceptedRecipients: [],
      failed: recipients.length,
      creditsUsed: 0,
      creditsLeft: null,
      campaignIds: [],
      error: 'The MOOLRE_SMS_API_KEY server secret is not configured.',
    };
  }

  const cleanSender = String(sender || '').trim().slice(0, 11);
  if (!cleanSender) {
    return {
      accepted: 0,
      acceptedRecipients: [],
      failed: recipients.length,
      creditsUsed: 0,
      creditsLeft: null,
      campaignIds: [],
      error: 'An approved Moolre Sender ID (1–11 characters) is required.',
    };
  }

  const result: MoolreSmsDispatchResult = {
    accepted: 0,
    acceptedRecipients: [],
    failed: 0,
    creditsUsed: 0,
    creditsLeft: null,
    campaignIds: [],
    error: null,
  };

  const batchPrefix = `CEKB-${Date.now().toString(36).toUpperCase()}`;

  for (let i = 0; i < recipients.length; i += MOOLRE_SMS_BATCH_SIZE) {
    const batch = recipients.slice(i, i + MOOLRE_SMS_BATCH_SIZE);
    const messages = batch.map((recipient, idx) => ({
      recipient: formatMoolreSmsRecipient(recipient),
      message,
      ref: `${batchPrefix}-${i + idx}`,
    }));

    const requestBody: Record<string, unknown> = {
      type: 1,
      senderid: cleanSender,
      messages,
    };
    if (options.network) {
      requestBody.network = options.network;
    }

    let response: Response;
    try {
      response = await fetchImpl(MOOLRE_SMS_SEND_URL, {
        method: 'POST',
        headers: buildMoolreSmsHeaders(vasKey),
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      result.failed += batch.length;
      result.error = 'Could not connect to Moolre SMS API. Please try again.';
      continue;
    }

    const payload = (await response.json().catch(() => null)) as Record<string, any> | null;
    const ok =
      response.ok &&
      (Number(payload?.status) === 1 || String(payload?.code || '').toUpperCase() === 'SMS01');

    if (ok) {
      result.accepted += batch.length;
      result.acceptedRecipients.push(...batch.map(toLocalGhanaNumber));
      const reqId = payload?.meta?.requestid || payload?.data?.requestid || `${batchPrefix}-${i}`;
      if (reqId) result.campaignIds.push(String(reqId).slice(0, 100));
      const used = Number(payload?.data?.credits_used ?? payload?.data?.units ?? 0);
      if (Number.isFinite(used) && used > 0) result.creditsUsed += used;
      const left = payload?.data?.balance ?? payload?.data?.credits_left;
      if (left !== undefined && left !== null && Number.isFinite(Number(left))) {
        result.creditsLeft = Number(left);
      }
    } else {
      result.failed += batch.length;
      const errMsg =
        (typeof payload?.message === 'string' && payload.message.trim().slice(0, 240)) ||
        `Moolre SMS rejected the request (HTTP ${response.status}${payload?.code ? `, code ${String(payload.code).slice(0, 30)}` : ''}).`;
      result.error = errMsg;
    }
  }

  return result;
}

/**
 * Query live Moolre SMS credit balance (`POST /open/sms/status` with `{ type: 2 }`).
 */
export async function getMoolreSmsBalance(
  options: { vasKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MoolreSmsApiResult> {
  const vasKey = getMoolreSmsKey(options.vasKey);
  const fetchImpl = options.fetchImpl || fetch;

  if (!vasKey) {
    return { ok: false, payload: null, error: 'MOOLRE_SMS_API_KEY is not configured.' };
  }

  try {
    const response = await fetchImpl(MOOLRE_SMS_STATUS_URL, {
      method: 'POST',
      headers: buildMoolreSmsHeaders(vasKey),
      body: JSON.stringify({ type: 2 }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok || Number(payload?.status) !== 1) {
      const msg = typeof payload?.message === 'string' ? payload.message.slice(0, 240) : '';
      return {
        ok: false,
        payload,
        error: msg || `Moolre SMS balance check failed (HTTP ${response.status}).`,
      };
    }
    const rawBalance = payload?.data?.balance ?? payload?.balance ?? 0;
    const balance = Number.isFinite(Number(rawBalance)) ? Number(rawBalance) : 0;
    return {
      ok: true,
      payload: {
        status: 'success',
        provider: 'moolre',
        balance,
        bonus: 0,
        raw: payload,
      },
      error: null,
    };
  } catch {
    return { ok: false, payload: null, error: 'Could not connect to Moolre SMS API.' };
  }
}

/**
 * List Sender IDs registered in the Moolre dashboard (`POST /open/sms/status` with `{ type: 7 }`).
 */
export async function getMoolreSenderIdStatus(
  senderName: string,
  options: { vasKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MoolreSmsApiResult> {
  const vasKey = getMoolreSmsKey(options.vasKey);
  const fetchImpl = options.fetchImpl || fetch;

  if (!vasKey) {
    return { ok: false, payload: null, error: 'MOOLRE_SMS_API_KEY is not configured.' };
  }

  try {
    const response = await fetchImpl(MOOLRE_SMS_STATUS_URL, {
      method: 'POST',
      headers: buildMoolreSmsHeaders(vasKey),
      body: JSON.stringify({ type: 7 }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, any> | null;
    if (!response.ok || Number(payload?.status) !== 1) {
      const msg = typeof payload?.message === 'string' ? payload.message.slice(0, 240) : '';
      return {
        ok: false,
        payload,
        error: msg || `Moolre Sender ID lookup failed (HTTP ${response.status}).`,
      };
    }
    const list: any[] = Array.isArray(payload?.data) ? payload.data : [];
    const target = String(senderName || '').trim().toLowerCase();
    const matched = list.find(
      (item) =>
        String(item?.senderid || item?.sender_id || item?.name || '').trim().toLowerCase() === target,
    );
    const approvalRaw = String(matched?.approval || matched?.status || 'pending').toLowerCase();
    const normalizedStatus = approvalRaw.includes('approv')
      ? 'Approved'
      : approvalRaw.includes('reject')
      ? 'Rejected'
      : 'Pending';

    return {
      ok: true,
      payload: {
        status: 'success',
        provider: 'moolre',
        summary: {
          sender_name: senderName,
          status: normalizedStatus,
          matched: Boolean(matched),
        },
        senderIds: list,
      },
      error: null,
    };
  } catch {
    return { ok: false, payload: null, error: 'Could not connect to Moolre SMS API.' };
  }
}

/**
 * Submit a new Sender ID to Moolre (`POST /open/sms/query` with `{ type: 3, senderids: [{ senderid }] }`).
 */
export async function registerMoolreSenderId(
  senderName: string,
  options: { vasKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MoolreSmsApiResult> {
  const vasKey = getMoolreSmsKey(options.vasKey);
  const fetchImpl = options.fetchImpl || fetch;

  if (!vasKey) {
    return {
      ok: false,
      payload: null,
      error: 'MOOLRE_SMS_API_KEY is not configured in Supabase Edge Function Secrets.',
    };
  }

  const cleanSender = String(senderName || '').trim().replace(/\s+/g, ' ');
  if (!cleanSender || cleanSender.length > 11) {
    return {
      ok: false,
      payload: null,
      error: 'Sender ID must be between 1 and 11 characters.',
    };
  }
  if (/^\d+$/.test(cleanSender.replace(/\s+/g, ''))) {
    return {
      ok: false,
      payload: null,
      error: 'Moolre Sender IDs cannot contain numbers only.',
    };
  }

  try {
    const response = await fetchImpl(MOOLRE_SMS_QUERY_URL, {
      method: 'POST',
      headers: buildMoolreSmsHeaders(vasKey),
      body: JSON.stringify({
        type: 3,
        senderids: [{ senderid: cleanSender }],
      }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, any> | null;
    const code = String(payload?.code || '').toUpperCase();
    const message = typeof payload?.message === 'string' ? payload.message.trim().slice(0, 240) : '';

    if (response.ok && (Number(payload?.status) === 1 || code === 'ASMQ12')) {
      const requestId = typeof payload?.meta?.requestid === 'string' ? payload.meta.requestid : null;
      return {
        ok: true,
        payload: {
          status: 'success',
          provider: 'moolre',
          code: code || null,
          requestId,
          message: message || 'Sender ID submitted to Moolre.',
          summary: {
            sender_name: cleanSender,
            status: 'Pending',
          },
          raw: payload,
        },
        error: null,
      };
    }

    // If Moolre reports the Sender ID already exists, fetch its current status from Moolre.
    if (/exist|duplicate|already/i.test(message)) {
      const existing = await getMoolreSenderIdStatus(cleanSender, { vasKey, fetchImpl });
      if (existing.ok && existing.payload?.summary?.matched) {
        return existing;
      }
    }

    return {
      ok: false,
      payload: {
        provider: 'moolre',
        code: code || null,
        message: message || null,
        raw: payload,
      },
      error:
        message ||
        `Moolre Sender ID submission failed (HTTP ${response.status}${code ? `, code ${code}` : ''}).`,
    };
  } catch {
    return {
      ok: false,
      payload: null,
      error: 'Could not connect to Moolre SMS API.',
    };
  }
}

