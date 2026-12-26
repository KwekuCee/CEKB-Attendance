// Calls portal-db actions that return their own top-level shape (login-like actions).
import { getPortalToken, runLocalPortal } from './portalDb';
import { isAccessDenied } from './billingAccess';

import {
  buildSupabaseFunctionHeaders,
  getSupabaseFunctionUrl,
  SUPABASE_DEFAULT_ANON_KEY,
} from './supabaseConfig';

const URL = getSupabaseFunctionUrl('portal-db');
const KEY = SUPABASE_DEFAULT_ANON_KEY;
function isLocalPortalFallbackEnabled(): boolean {
  const viteFlag =
    typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env.VITE_ENABLE_LOCAL_PORTAL
      : undefined;
  if (viteFlag === 'false') return false;
  const nodeFlag =
    typeof process !== 'undefined' && process.env
      ? process.env.VITE_ENABLE_LOCAL_PORTAL
      : undefined;
  if (nodeFlag === 'false') return false;
  return true;
}

const ALLOW_LOCAL_FALLBACK = isLocalPortalFallbackEnabled();

function withActionablePortalError(data: any, action: unknown) {
  if (action === 'mnotifyUser' && data?.error?.message === 'Unknown request.') {
    return {
      ...data,
      error: {
        ...data.error,
        message: 'Sender ID and SMS are not enabled on the server yet. Deploy the latest portal-db Supabase Edge Function, then try again.',
      },
    };
  }
  if (action === 'devAction' && data?.error === 'Unknown operation') {
    return {
      ...data,
      error: {
        message: 'The deployed portal-db function does not support this Developer action yet. Deploy the latest portal-db Supabase Edge Function, then try again.',
      },
    };
  }
  return data;
}

async function readPortalResponse(res: Response): Promise<any> {
  const contentType = res.headers?.get('content-type') || '';
  if (contentType.includes('json')) {
    try {
      return await res.json();
    } catch (err: any) {
      console.warn(`portal-db returned invalid JSON (${res.status}):`, err?.message || err);
      return null;
    }
  }

  try {
    const text = await res.text();
    console.warn(
      `portal-db returned non-JSON response (${res.status}, ${contentType || 'unknown content-type'}):`,
      text.slice(0, 300)
    );
  } catch (err: any) {
    console.warn(`portal-db response could not be read (${res.status}):`, err?.message || err);
  }
  return null;
}

function isMaintenanceResponse(data: any) {
  return Boolean(data?.maintenance || data?.error?.maintenance || data?.error?.message?.toLowerCase?.().includes('maintenance'));
}

export async function rawPortal(payload: Record<string, unknown>, token?: string | null): Promise<any> {
  if (!URL) {
    if (ALLOW_LOCAL_FALLBACK) return runLocalPortal(payload, token);
    return { success: false, error: { message: 'The server service is not configured.' } };
  }
  try {
    const t = token ?? getPortalToken();
    const headers = buildSupabaseFunctionHeaders(
      t ? { 'x-portal-session': t } : {},
      KEY,
    );
    const res = await fetch(URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const response = await readPortalResponse(res);
      if (isAccessDenied(res.status)) {
        return {
          success: false,
          error: {
            message: res.status === 401 ? 'Please sign in again to continue.' : 'You do not have permission to perform this action.',
            code: res.status === 401 ? 'AUTH_REQUIRED' : 'FORBIDDEN',
          },
        };
      }
      if (isMaintenanceResponse(response)) {
        return withActionablePortalError(
          response || { success: false, maintenance: true, error: { message: 'The system is under maintenance.' } },
          payload.action,
        );
      }
      if (ALLOW_LOCAL_FALLBACK) return runLocalPortal(payload, token);
      return withActionablePortalError(
        response || { success: false, error: { message: `The server rejected the request (${res.status}).` } },
        payload.action,
      );
    }
    const data = await readPortalResponse(res);
    if (!data && ALLOW_LOCAL_FALLBACK) return runLocalPortal(payload, token);
    if (!data) return { success: false, error: { message: 'The server returned an invalid response.' } };
    return withActionablePortalError(data, payload.action);
  } catch (err: any) {
    if (ALLOW_LOCAL_FALLBACK) {
      console.warn('portal-db request failed, using local portal fallback:', err?.message || err);
      return runLocalPortal(payload, token);
    }
    console.warn('portal-db request failed:', err?.message || err);
    return { success: false, error: { message: 'Could not reach the server. Please try again.' } };
  }
}
