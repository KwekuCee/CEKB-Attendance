// Official Moolre Payments API client helper (server-side Edge Functions only).
// Strictly separates Moolre's two API keys:
//   - MOOLRE_PUBLIC_KEY  -> X-API-PUBKEY (Collections, OTP confirmation, Transaction Status)
//   - MOOLRE_PRIVATE_KEY -> X-API-KEY    (Account status, wallet balance, payouts, statements)
//   - MOOLRE_API_USER    -> X-API-USER   (Required on all payment requests)

export const MOOLRE_API_BASE = 'https://api.moolre.com';

export interface MoolreConfig {
  apiUser: string;
  publicKey: string;
  privateKey: string;
  accountNumber: string;
  webhookSecret: string;
  smsApiKey: string;
}

function readServerEnv(name: string): string {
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

export function getMoolreConfig(override?: Partial<MoolreConfig>): MoolreConfig {
  const apiUser = override?.apiUser ?? readServerEnv('MOOLRE_API_USER');
  const publicKey = override?.publicKey ?? readServerEnv('MOOLRE_PUBLIC_KEY');
  const privateKey =
    override?.privateKey ??
    (readServerEnv('MOOLRE_PRIVATE_KEY') || readServerEnv('MOOLRE_API_KEY'));
  const accountNumber = override?.accountNumber ?? readServerEnv('MOOLRE_ACCOUNT_NUMBER');
  const webhookSecret = override?.webhookSecret ?? readServerEnv('MOOLRE_WEBHOOK_SECRET');
  const smsApiKey =
    override?.smsApiKey ??
    (readServerEnv('MOOLRE_SMS_API_KEY') || readServerEnv('MOOLRE_VAS_KEY'));

  return {
    apiUser: apiUser.trim(),
    publicKey: publicKey.trim(),
    privateKey: privateKey.trim(),
    accountNumber: accountNumber.trim(),
    webhookSecret: webhookSecret.trim(),
    smsApiKey: smsApiKey.trim(),
  };
}

/**
 * Headers for Collections (Money In) and Transaction Status verification.
 * Uses X-API-USER + X-API-PUBKEY per Moolre API documentation.
 */
export function buildMoolreCollectionHeaders(cfg: Pick<MoolreConfig, 'apiUser' | 'publicKey'>): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-API-USER': cfg.apiUser,
    'X-API-PUBKEY': cfg.publicKey,
  };
}

/**
 * Headers for Private / Money-Out / Account Balance operations.
 * Uses X-API-USER + X-API-KEY (Private Key) — strictly server-side only.
 */
export function buildMoolrePrivateHeaders(cfg: Pick<MoolreConfig, 'apiUser' | 'privateKey'>): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-API-USER': cfg.apiUser,
    'X-API-KEY': cfg.privateKey,
  };
}

export interface MoolreInitiateParams {
  accountNumber: string;
  channelCode: string;
  payer: string;
  amount: number;
  externalRef: string;
  reference: string;
  otpCode?: string;
  sessionId?: string;
}

/**
 * Builds the official POST /open/transact/payment JSON body.
 * `type: 1` denotes Mobile Money Collection.
 */
export function buildMoolreInitiatePayload(params: MoolreInitiateParams): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    type: 1,
    channel: parseInt(params.channelCode, 10) || 13,
    currency: 'GHS',
    payer: params.payer,
    amount: params.amount,
    externalref: params.externalRef,
    reference: params.reference,
    accountnumber: params.accountNumber,
  };
  if (params.otpCode) payload.otpcode = params.otpCode;
  if (params.sessionId) payload.sessionid = params.sessionId;
  return payload;
}

/**
 * Builds the official POST /open/transact/status JSON body.
 * `type: 1` (collection status), `idtype: "1"` (lookup by externalref).
 */
export function buildMoolreStatusPayload(externalRef: string, accountNumber: string): Record<string, unknown> {
  return {
    type: 1,
    idtype: '1',
    id: externalRef,
    accountnumber: accountNumber,
  };
}

/**
 * Detects whether Moolre requires an SMS OTP before triggering the USSD prompt.
 * Moolre returns code `TP14` when OTP verification is needed.
 */
export function detectMoolreNeedsOtp(response: any, channelName?: string): boolean {
  const code = String(response?.code || response?.data?.code || '').toUpperCase();
  if (code === 'TP14') return true;
  if (response?.data?.needs_otp === true || response?.needs_otp === true) return true;
  return String(channelName || '').toLowerCase() === 'telecel' && code !== 'TP01';
}

/**
 * Interprets Moolre transaction status responses into normalized status values.
 */
export function parseMoolreTxStatus(response: any): 'paid' | 'failed' | 'pending' {
  const rawStatus = response?.data?.txstatus ?? response?.txstatus;
  if (rawStatus !== undefined && rawStatus !== null && rawStatus !== '') {
    const n = Number(rawStatus);
    if (n === 1) return 'paid';
    if (n === 2) return 'failed';
    return 'pending';
  }
  const code = String(response?.code || '').toUpperCase();
  if (code === 'TP01' && Number(response?.status) === 1 && response?.data?.txstatus === 1) {
    return 'paid';
  }
  return 'pending';
}

/**
 * Server-side verification of Moolre Private API Key via Account Status endpoint.
 */
export async function checkMoolrePrivateAccountStatus(
  cfg: MoolreConfig = getMoolreConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; balance?: number | null; message: string }> {
  if (!cfg.apiUser || !cfg.privateKey || !cfg.accountNumber) {
    return {
      ok: false,
      message: 'MOOLRE_API_USER, MOOLRE_PRIVATE_KEY, and MOOLRE_ACCOUNT_NUMBER are required.',
    };
  }
  try {
    const res = await fetchImpl(`${MOOLRE_API_BASE}/open/account/status`, {
      method: 'POST',
      headers: buildMoolrePrivateHeaders(cfg),
      body: JSON.stringify({
        type: 1,
        accountnumber: cfg.accountNumber,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || Number(data?.status) === 0) {
      return {
        ok: false,
        message: String(data?.message || `Moolre account check failed (HTTP ${res.status}).`).slice(0, 200),
      };
    }
    const rawBal = data?.data?.balance ?? data?.data?.available_balance ?? data?.balance ?? null;
    const balance = rawBal !== null && Number.isFinite(Number(rawBal)) ? Number(rawBal) : null;
    return {
      ok: true,
      balance,
      message: data?.message ? String(data.message).slice(0, 160) : 'Connected to Moolre account.',
    };
  } catch {
    return { ok: false, message: 'Could not reach Moolre API.' };
  }
}
