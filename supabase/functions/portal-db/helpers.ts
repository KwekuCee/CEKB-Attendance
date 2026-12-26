// Shared security, sanitization, and normalization helpers for the portal-db edge function.

export interface Session {
  role: string;
  user_email: string | null;
  user_name: string | null;
  church_name: string | null;
  church_id: string | null;
}

export const SENSITIVE_COLUMNS = [
  'password_hash',
  'password',
  'apiKey',
  'apiSecret',
  'api_key',
  'api_secret',
];

export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function stripSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitive);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!SENSITIVE_COLUMNS.includes(k)) out[k] = stripSensitive(v);
    }
    return out;
  }
  return value;
}

export function safeSmsConfig(value: unknown) {
  const config = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    provider: 'Moolre',
    senderId: typeof config.senderId === 'string' ? config.senderId.slice(0, 11) : '',
    enabled: config.enabled === true,
    apiKeyConfigured: Boolean(
      Deno.env.get('MOOLRE_SMS_API_KEY')?.trim() || Deno.env.get('MOOLRE_VAS_KEY')?.trim(),
    ),
  };
}

export function stripSmsCredentials(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSmsCredentials);
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(row)) {
      out[key] = key === 'setting_value' && row.setting_key === 'sms_config'
        ? safeSmsConfig(item)
        : stripSmsCredentials(item);
    }
    return out;
  }
  return value;
}

export function normalizeGhanaPhone(value: unknown): string | null {
  const digits = String(value || '').replace(/\D/g, '');
  const local = digits.startsWith('233') && digits.length === 12 ? `0${digits.slice(3)}` : digits;
  return /^0\d{9}$/.test(local) ? local : null;
}
