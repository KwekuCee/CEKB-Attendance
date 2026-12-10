// Calls portal-db actions that return their own top-level shape (login-like actions).
import { getPortalToken, runLocalPortal } from './portalDb';
import { isAccessDenied } from './billingAccess';

const LOVABLE_SUPABASE_URL = 'https://bouwuqpzplazpwuwyphq.supabase.co';
const CUSTOM_URL = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) || (typeof process !== 'undefined' && process.env?.VITE_SUPABASE_URL) || '';
const BASE_URL = CUSTOM_URL || LOVABLE_SUPABASE_URL;
const URL = `${BASE_URL}/functions/v1/portal-db`;
const KEY = (typeof import.meta !== 'undefined' && (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env?.VITE_SUPABASE_ANON_KEY)) || (typeof process !== 'undefined' && (process.env?.VITE_SUPABASE_PUBLISHABLE_KEY || process.env?.VITE_SUPABASE_ANON_KEY)) || '';
const ALLOW_LOCAL_FALLBACK =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_ENABLE_LOCAL_PORTAL !== 'false') &&
  (typeof process !== 'undefined' && process.env?.VITE_ENABLE_LOCAL_PORTAL !== 'false');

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
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(t ? { 'x-portal-session': t } : {}),
    };
    if (KEY) {
      headers['apikey'] = KEY;
      headers['Authorization'] = `Bearer ${KEY}`;
    }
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
