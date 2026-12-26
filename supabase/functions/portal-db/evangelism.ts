// Evangelism record persistence handlers for portal-db.
import type { Session } from './helpers.ts';

type JsonResponder = (body: unknown, status?: number) => Response;

export async function handleSaveEvangelismRecords(
  admin: any,
  json: JsonResponder,
  body: any,
  session: Session | null,
) {
  if (!session) return json({ error: { message: 'Please sign in to save evangelism records.' } }, 401);
  if (!['Leader', 'Church Pastor', 'Church Admin', 'Superadmin', 'Developer'].includes(session.role)) {
    return json({ error: { message: 'Your account cannot modify evangelism records.' } }, 403);
  }

  const rawList = Array.isArray(body?.records) ? body.records : (body?.record ? [body.record] : []);
  if (!rawList.length) return json({ error: { message: 'No evangelism records provided.' } }, 400);

  const isGlobalRole = session.role === 'Superadmin' || session.role === 'Developer';
  const churchCache = new Map<string, string | null>();
  const resolveChurchId = async (churchName: string): Promise<string | null> => {
    const key = churchName.trim().toLowerCase();
    if (!key) return null;
    if (churchCache.has(key)) return churchCache.get(key) || null;
    const { data: ch } = await admin.from('churches').select('id').ilike('name', churchName.trim()).maybeSingle();
    const id = (ch as any)?.id || null;
    churchCache.set(key, id);
    return id;
  };

  const rows: Record<string, unknown>[] = [];
  const now = new Date().toISOString();
  for (const item of rawList.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const churchName = isGlobalRole
      ? String(item.church || session.church_name || '').trim()
      : String(session.church_name || '').trim();
    if (!churchName) return json({ error: { message: 'Your account is not linked to a church branch.' } }, 403);

    const churchId = (!isGlobalRole && session.church_id) ? session.church_id : await resolveChurchId(churchName);
    rows.push({
      id: String(item.id || `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`).slice(0, 120),
      full_name: String(item.fullName || item.full_name || '').trim().slice(0, 160),
      phone: String(item.phone || '').trim().slice(0, 40),
      gender: item.gender ? String(item.gender).slice(0, 20) : null,
      location: item.location ? String(item.location).trim().slice(0, 160) : null,
      date_won: String(item.dateWon || item.date_won || now.slice(0, 10)).slice(0, 20),
      leader_id: item.leaderId || item.leader_id ? String(item.leaderId || item.leader_id).slice(0, 120) : null,
      leader_name: String(item.leaderName || item.leader_name || session.user_name || 'Leader').trim().slice(0, 160),
      cell_or_pcf_name: item.cellOrPcfName || item.cell_or_pcf_name ? String(item.cellOrPcfName || item.cell_or_pcf_name).slice(0, 160) : null,
      church: churchName,
      church_name: churchName,
      church_id: churchId,
      notes: item.notes ? String(item.notes).slice(0, 1000) : null,
      status: String(item.status || 'Soul Won').slice(0, 60),
      member_id: item.memberId || item.member_id ? String(item.memberId || item.member_id).slice(0, 120) : null,
      updated_at: now,
    });
  }

  if (!rows.length) return json({ error: { message: 'No valid evangelism records found.' } }, 400);

  let { error } = await admin.from('evangelism_records').upsert(rows, { onConflict: 'id' });
  if (error && /church_name/i.test(error.message)) {
    const fallbackRows = rows.map(({ church_name: _ignored, ...rest }) => rest);
    const retry = await admin.from('evangelism_records').upsert(fallbackRows, { onConflict: 'id' });
    error = retry.error;
  }
  if (error) return json({ error: { message: error.message } }, 400);
  return json({ success: true, count: rows.length });
}

export async function handleUpdateEvangelismRecord(
  admin: any,
  json: JsonResponder,
  body: any,
  session: Session | null,
) {
  if (!session) return json({ error: { message: 'Please sign in to update evangelism records.' } }, 401);
  if (!['Leader', 'Church Pastor', 'Church Admin', 'Superadmin', 'Developer'].includes(session.role)) {
    return json({ error: { message: 'Your account cannot update evangelism records.' } }, 403);
  }
  const id = String(body?.id || '').trim();
  if (!id) return json({ error: { message: 'Record ID is required.' } }, 400);

  const updates = body?.updates && typeof body.updates === 'object' ? body.updates : {};
  const dbUpdates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (updates.status !== undefined) dbUpdates.status = String(updates.status).slice(0, 60);
  if (updates.memberId !== undefined) dbUpdates.member_id = updates.memberId ? String(updates.memberId).slice(0, 120) : null;
  if (updates.notes !== undefined) dbUpdates.notes = updates.notes ? String(updates.notes).slice(0, 1000) : null;
  if (updates.fullName !== undefined) dbUpdates.full_name = String(updates.fullName).trim().slice(0, 160);
  if (updates.phone !== undefined) dbUpdates.phone = String(updates.phone).trim().slice(0, 40);

  let q = admin.from('evangelism_records').update(dbUpdates).eq('id', id);
  if (session.role !== 'Superadmin' && session.role !== 'Developer') {
    if (!session.church_name) return json({ error: { message: 'Your account is not linked to a branch yet.' } }, 403);
    q = q.ilike('church', session.church_name);
  }

  const { error } = await q;
  if (error) return json({ error: { message: error.message } }, 400);
  return json({ success: true });
}
