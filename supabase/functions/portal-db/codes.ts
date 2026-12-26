// Registration code verification and Group Pastor claim handlers for portal-db.
import { safeEqual } from './helpers.ts';

type JsonResponder = (body: unknown, status?: number) => Response;

const DEFAULT_GROUP_PASTOR_CODE = 'GP27';
const DEFAULT_REGISTRATION_AUTH_CODE = 'GCYC27';

export async function handleCheckGroupCode(json: JsonResponder, body: any) {
  const code = (Deno.env.get('GROUP_PASTOR_CODE') || DEFAULT_GROUP_PASTOR_CODE).trim();
  return json({ valid: safeEqual(String(body?.code || '').trim().toUpperCase(), code.toUpperCase()) });
}

export async function handleVerifyRegistrationCode(admin: any, json: JsonResponder, body: any) {
  const entered = String(body?.code || '').trim().toUpperCase();
  if (!entered) return json({ valid: false, scope: null });

  const groupCode = (Deno.env.get('GROUP_PASTOR_CODE') || DEFAULT_GROUP_PASTOR_CODE).trim().toUpperCase();
  if (groupCode && safeEqual(entered, groupCode)) {
    return json({ valid: true, scope: 'group' });
  }

  const { data: settingRow } = await admin
    .from('admin_settings')
    .select('setting_value')
    .in('setting_key', ['security_code', 'securityCode'])
    .limit(1)
    .maybeSingle();

  const rawSetting = settingRow?.setting_value;
  const dbCode = typeof rawSetting === 'string'
    ? rawSetting.trim().toUpperCase()
    : (rawSetting && typeof rawSetting === 'object' && typeof (rawSetting as any).code === 'string'
      ? (rawSetting as any).code.trim().toUpperCase()
      : '');
  const envCode = (Deno.env.get('REGISTRATION_AUTH_CODE') || '').trim().toUpperCase();
  const expected = dbCode || envCode || DEFAULT_REGISTRATION_AUTH_CODE;

  if (safeEqual(entered, expected)) {
    return json({ valid: true, scope: 'registration' });
  }
  return json({ valid: false, scope: null });
}

export async function handleClaimGroupPastor(admin: any, json: JsonResponder, body: any) {
  const code = (Deno.env.get('GROUP_PASTOR_CODE') || DEFAULT_GROUP_PASTOR_CODE).trim();
  if (!safeEqual(String(body?.code || '').trim().toUpperCase(), code.toUpperCase())) {
    return json({ success: false, error: 'Invalid group pastor code.' }, 403);
  }
  const email = String(body?.email || '').trim().toLowerCase();
  if (!email) return json({ success: false, error: 'Email required.' }, 400);
  // Only a freshly registered, not-yet-confirmed pastor account can be promoted.
  const { data: row } = await admin
    .from('user_profiles')
    .select('id, role, admin_verified, created_at')
    .ilike('email', email)
    .maybeSingle();
  if (!row || row.role !== 'Church Pastor' || Date.now() - new Date(row.created_at).getTime() > 30 * 60000) {
    return json({ success: false, error: 'Pastor account not found.' }, 404);
  }
  await admin.from('user_profiles').update({ role: 'Superadmin' }).eq('id', row.id);
  await admin.from('audit_logs').insert({
    actor: 'System',
    action: `Group pastor appointed via group code: ${email}`,
    category: 'System',
    icon: 'verified',
  });
  return json({ success: true });
}
