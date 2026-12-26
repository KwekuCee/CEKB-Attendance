// Single source of truth for Supabase connection URLs and public API keys.
// All client-side gateways and edge-function callers import from this module
// rather than duplicating fallback project URLs or env var lookups.

export const DEFAULT_SUPABASE_URL = 'https://ufokdhrlmrztksmyrwpq.supabase.co';
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_UAsjeGekXmZf56sh9YjJ2A_j48PPOwf';

// Backwards-compatible export name kept for existing imports.
export const LOVABLE_SUPABASE_URL = DEFAULT_SUPABASE_URL;

function readEnv(key: string): string {
  const fromVite =
    typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env[key]
      : undefined;
  if (typeof fromVite === 'string' && fromVite.length > 0) return fromVite;
  const fromNode = typeof process !== 'undefined' && process.env ? process.env[key] : undefined;
  if (typeof fromNode === 'string' && fromNode.length > 0) return fromNode;
  return '';
}

export const RAW_SUPABASE_URL = readEnv('VITE_SUPABASE_URL');

export const RAW_SUPABASE_KEY =
  readEnv('VITE_SUPABASE_PUBLISHABLE_KEY') || readEnv('VITE_SUPABASE_ANON_KEY');

export const SUPABASE_DEFAULT_URL = RAW_SUPABASE_URL || DEFAULT_SUPABASE_URL;

export const SUPABASE_DEFAULT_PUBLISHABLE_KEY =
  RAW_SUPABASE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY;

export const SUPABASE_DEFAULT_ANON_KEY = SUPABASE_DEFAULT_PUBLISHABLE_KEY;

/**
 * New Supabase opaque keys (`sb_publishable_*`, `sb_secret_*`) are NOT JWTs and
 * must be passed via the `apikey` header rather than `Authorization: Bearer`.
 */
export function isOpaqueSupabaseApiKey(value?: string): boolean {
  return Boolean(value && (value.startsWith('sb_publishable_') || value.startsWith('sb_secret_')));
}

export function buildSupabaseFunctionHeaders(
  extra: Record<string, string> = {},
  key: string = SUPABASE_DEFAULT_PUBLISHABLE_KEY
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (key) {
    headers['apikey'] = key;
    if (!isOpaqueSupabaseApiKey(key) && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${key}`;
    }
  }
  return headers;
}

export function getSupabaseFunctionUrl(functionName: string): string {
  return SUPABASE_DEFAULT_URL ? `${SUPABASE_DEFAULT_URL}/functions/v1/${functionName}` : '';
}
