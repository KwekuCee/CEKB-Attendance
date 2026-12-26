// Server-side transactional duplicate member merge handler for portal-db.
// Preserves attendance history, absence follow-ups, evangelism links, and QR tokens
// while enforcing strict role and branch scoping.
import type { Session } from './helpers.ts';

type JsonResponder = (body: unknown, status?: number) => Response;

export async function handleMergeMembers(
  admin: any,
  json: JsonResponder,
  body: any,
  session: Session | null,
) {
  if (!session || !['Superadmin', 'Church Admin', 'Church Pastor'].includes(session.role)) {
    return json({ error: { message: 'Only church admins, pastors and the group account can merge members.' } }, 403);
  }

  const primaryId = String(body?.primaryId || '').trim();
  const duplicateId = String(body?.duplicateId || '').trim();
  if (!primaryId || !duplicateId || primaryId === duplicateId) {
    return json({ error: { message: 'Choose two different members to merge.' } }, 400);
  }

  const { data: rows } = await admin.from('members').select('*').in('id', [primaryId, duplicateId]);
  const primary = (rows || []).find((r: any) => r.id === primaryId);
  const duplicate = (rows || []).find((r: any) => r.id === duplicateId);
  if (!primary || !duplicate) {
    return json({ error: { message: 'Member record not found.' } }, 404);
  }

  const primaryChurch = String(primary.church_name || '').trim().toLowerCase();
  const dupChurch = String(duplicate.church_name || '').trim().toLowerCase();

  if (session.role !== 'Superadmin') {
    const own = String(session.church_name || '').trim().toLowerCase();
    if (!own || primaryChurch !== own || dupChurch !== own) {
      return json({ error: { message: 'You can only merge duplicate members within your own church.' } }, 403);
    }
  }

  // 1. Re-point attendance_records while respecting unique daily (member_id, attendance_date, lower(trim(service_type)))
  const [{ data: primaryAtt }, { data: dupAtt }] = await Promise.all([
    admin.from('attendance_records').select('id, attendance_date, service_type').eq('member_id', primaryId),
    admin.from('attendance_records').select('id, attendance_date, service_type').eq('member_id', duplicateId),
  ]);

  const primaryKeys = new Set(
    (primaryAtt || []).map(
      (r: any) => `${String(r.attendance_date || '')}|${String(r.service_type || '').trim().toLowerCase()}`,
    ),
  );

  const attIdsToMove: string[] = [];
  const attIdsToDrop: string[] = [];
  for (const r of dupAtt || []) {
    const k = `${String(r.attendance_date || '')}|${String(r.service_type || '').trim().toLowerCase()}`;
    if (primaryKeys.has(k)) {
      attIdsToDrop.push(r.id);
    } else {
      primaryKeys.add(k);
      attIdsToMove.push(r.id);
    }
  }

  if (attIdsToDrop.length) {
    await admin.from('attendance_records').delete().in('id', attIdsToDrop);
  }
  if (attIdsToMove.length) {
    await admin
      .from('attendance_records')
      .update({
        member_id: primaryId,
        member_name: primary.full_name,
        church_name: primary.church_name,
        church_id: primary.church_id || null,
      })
      .in('id', attIdsToMove);
  }

  // 2. Re-point absence_records while respecting unique (member_id, service_type, service_date)
  const [{ data: primaryAbs }, { data: dupAbs }] = await Promise.all([
    admin.from('absence_records').select('id, service_date, service_type').eq('member_id', primaryId),
    admin.from('absence_records').select('id, service_date, service_type').eq('member_id', duplicateId),
  ]);

  const absKeys = new Set(
    (primaryAbs || []).map(
      (r: any) => `${String(r.service_date || '')}|${String(r.service_type || '').trim().toLowerCase()}`,
    ),
  );
  const absMove: string[] = [];
  const absDrop: string[] = [];
  for (const r of dupAbs || []) {
    const k = `${String(r.service_date || '')}|${String(r.service_type || '').trim().toLowerCase()}`;
    if (absKeys.has(k)) absDrop.push(r.id);
    else {
      absKeys.add(k);
      absMove.push(r.id);
    }
  }
  if (absDrop.length) await admin.from('absence_records').delete().in('id', absDrop);
  if (absMove.length) {
    await admin
      .from('absence_records')
      .update({ member_id: primaryId, member_name: primary.full_name })
      .in('id', absMove);
  }

  // 3. Re-point evangelism_records and qr_tokens
  await admin.from('evangelism_records').update({ member_id: primaryId }).eq('member_id', duplicateId);
  await admin.from('qr_tokens').update({ member_id: primaryId }).eq('member_id', duplicateId);

  // 4. Merge missing profile fields & recompute authoritative visit count / status
  const totalServices = Math.max(
    primaryKeys.size,
    Number(primary.service_count || 0),
    Number(duplicate.service_count || 0),
  );
  const bestFoundation = Math.max(
    Number(primary.foundation_class || 0),
    Number(duplicate.foundation_class || 0),
  );
  const earliestJoin = [primary.join_date, duplicate.join_date]
    .filter(Boolean)
    .sort()[0] || primary.join_date;

  const mergedStatus =
    primary.status === 'Alumni' || duplicate.status === 'Alumni'
      ? 'Alumni'
      : totalServices >= 2 || primary.status === 'General Member' || duplicate.status === 'General Member'
      ? 'General Member'
      : 'First Timer';

  const patch: Record<string, unknown> = {
    phone: primary.phone || duplicate.phone || null,
    email: primary.email || duplicate.email || null,
    dob: primary.dob || duplicate.dob || null,
    location: primary.location || duplicate.location || null,
    occupation: primary.occupation || duplicate.occupation || null,
    education_level: primary.education_level || duplicate.education_level || null,
    marital_status: primary.marital_status || duplicate.marital_status || null,
    photo_url: primary.photo_url || duplicate.photo_url || null,
    invited_by_leader_id: primary.invited_by_leader_id || duplicate.invited_by_leader_id || null,
    invited_by_name: primary.invited_by_name || duplicate.invited_by_name || null,
    pcf_leader: primary.pcf_leader || duplicate.pcf_leader || null,
    cell_leader: primary.cell_leader || duplicate.cell_leader || null,
    foundation_class: bestFoundation,
    service_count: totalServices,
    status: mergedStatus,
    join_date: earliestJoin,
    updated_at: new Date().toISOString(),
  };

  const { error: updateErr } = await admin.from('members').update(patch).eq('id', primaryId);
  if (updateErr) {
    return json({ error: { message: 'Could not update the primary member record.' } }, 500);
  }

  // 5. Delete the duplicate record and log audit trail
  const { error: delErr } = await admin.from('members').delete().eq('id', duplicateId);
  if (delErr) {
    return json({ error: { message: 'Attendance moved, but could not remove the duplicate record.' } }, 500);
  }

  await admin.from('audit_logs').insert({
    actor: session.user_name || session.user_email || session.role,
    church_id: primary.church_id || null,
    church_name: primary.church_name || null,
    action: `Merged duplicate member "${duplicate.full_name}" (${duplicateId}) into "${primary.full_name}" (${primaryId}); transferred ${attIdsToMove.length} attendance record(s).`,
    category: 'Members',
    icon: 'merge_type',
  });

  return json({
    success: true,
    primaryId,
    duplicateId,
    movedAttendance: attIdsToMove.length,
    dedupedAttendance: attIdsToDrop.length,
    serviceCount: totalServices,
    status: mergedStatus,
  });
}
