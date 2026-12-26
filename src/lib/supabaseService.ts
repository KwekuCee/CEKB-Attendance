import { getSupabase } from './supabase';
import { getPortalToken, setPortalToken } from './portalDb';
import { rawPortal } from './rawPortal';
import {
  Member,
  Leader,
  AttendanceRecord,
  ChurchBranch,
  ChurchAdminAccount,
  AuditLogItem,
  PromotionQueueItem,
  AuthSessionUser
} from '../types';
import type { ServiceSchedule } from '../utils/serviceTiming';
import { decodeFollowUpNote, type FollowUpStatus } from '../utils/followUpUtils';
import type { BranchGoal } from '../utils/goalsAndTree';
import {
  readOfflineQueue,
  enqueueOfflineCheckIn,
  flushOfflineQueue
} from './offlineQueue';

export const SESSION_STORAGE_KEY = 'gcyc_auth_session';

export function saveStoredSession(user: AuthSessionUser): void {
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(user));
  } catch (err) {
    console.warn('Failed to save session to localStorage:', err);
  }
}

export function getStoredSession(): AuthSessionUser | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    if (raw.toLowerCase().includes('calabar')) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem('gcyc_portal_token');
      return null;
    }
    const parsed = JSON.parse(raw);
    if (parsed && parsed.role && (parsed.name || parsed.email)) {
      if (parsed.church && typeof parsed.church === 'string' && parsed.church.toLowerCase().includes('calabar')) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        localStorage.removeItem('gcyc_portal_token');
        return null;
      }
      return {
        id: parsed.id || '',
        name: parsed.name || 'Administrator',
        role: parsed.role,
        church: parsed.church || '',
        zone: parsed.zone || '',
        avatar: parsed.avatar || '',
        email: parsed.email || '',
        phone: parsed.phone || ''
      };
    }
  } catch (err) {
    console.warn('Failed to parse session from localStorage:', err);
  }
  return null;
}

export function clearStoredSession(): void {
  setPortalToken(null);
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch (err) {
    console.warn('Failed to clear session from localStorage:', err);
  }
}

export async function signOutFromSupabase(): Promise<void> {
  clearStoredSession();
  const client = getSupabase();
  if (client) {
    try {
      await client.auth.signOut();
    } catch (e) { }
  }
}

/**
 * Service wrapper to interact directly with Supabase PostgreSQL tables.
 * Performs async fetch, upsert, and deletion with safe fallbacks and detailed error logging.
 */

// ============================================================================
// 1. MEMBERS CRUD
// ============================================================================

export async function fetchMembersFromSupabase(): Promise<Member[] | null> {
  const client = getSupabase();
  if (!client) return null;

  try {
    const { data, error } = await client.from('members').select('*').order('created_at', { ascending: false });
    if (error) {
      console.warn('Supabase fetchMembers error:', error.message);
      return null;
    }
    if (!data || data.length === 0) return [];

    return data.map((row: any) => ({
      id: row.id,
      fullName: row.full_name,
      phone: row.phone || '',
      email: row.email || '',
      dob: row.dob || '',
      role: (row.role === 'Leader' || row.role === 'First Timer') ? row.role : 'Member',
      occupation: row.occupation || 'General',
      education: row.education_level || 'Tertiary',
      location: row.location || 'Korle Bu',
      church: row.church_name || 'Unassigned',
      joinDate: row.join_date || row.created_at?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      initials: (row.full_name || 'MB').split(' ').filter(Boolean).map((n: string) => n ? n[0] : '').join('').toUpperCase().slice(0, 2) || 'MB',
      serviceCount: Number(row.service_count ?? 0),
      foundationClass: row.foundation_class || 0,
      status: row.status || 'First Timer',
      invitedBy: row.invited_by_name || 'Self Check-In',
      invitedByLeaderId: row.invited_by_leader_id || undefined,
      gender: row.gender || 'Male',
      maritalStatus: row.marital_status || undefined,
      photoUrl: row.photo_url || undefined

    }));
  } catch (err) {
    console.error('Error in fetchMembersFromSupabase:', err);
    return null;
  }
}

// Resolves a church branch name to its database id so records route to the right branch.
const churchIdCache = new Map<string, string | null>();
export async function resolveChurchId(churchName?: string): Promise<string | null> {
  const name = (churchName || '').trim();
  if (!name) return null;
  const key = name.toLowerCase();
  if (churchIdCache.has(key)) return churchIdCache.get(key) || null;
  const client = getSupabase();
  if (!client) return null;
  try {
    const { data } = await client.from('churches').select('id').ilike('name', name).maybeSingle();
    const id = (data as any)?.id || null;
    churchIdCache.set(key, id);
    return id;
  } catch {
    return null;
  }
}

export async function saveMemberToSupabase(member: Member): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const payload = {
      id: member.id,
      full_name: member.fullName,
      email: member.email || null,
      phone: member.phone,
      dob: member.dob || null,
      role: member.role,
      occupation: member.occupation,
      education_level: member.education,
      location: member.location,
      church_id: await resolveChurchId(member.church),
      church_name: member.church,
      invited_by_name: member.invitedBy,
      invited_by_leader_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test((member as any).invitedByLeaderId || '')
        ? (member as any).invitedByLeaderId
        : null,
      service_count: member.serviceCount,
      foundation_class: member.foundationClass,
      status: member.status,
      gender: member.gender || null,
      marital_status: member.maritalStatus || null,
      photo_url: member.photoUrl || null,
      join_date: member.joinDate
    };

    const { error } = await client.from('members').upsert(payload, { onConflict: 'id' });
    if (error) {
      console.warn('Supabase saveMember error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in saveMemberToSupabase:', err);
    return false;
  }
}

export async function deleteMemberFromSupabase(memberId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('members').delete().eq('id', memberId);
    if (error) {
      console.warn('Supabase deleteMember error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in deleteMemberFromSupabase:', err);
    return false;
  }
}

// ============================================================================
// 2. LEADERS CRUD
// ============================================================================

export async function fetchLeadersFromSupabase(): Promise<Leader[] | null> {
  const client = getSupabase();
  if (!client) return null;

  try {
    const { data, error } = await client.from('leaders').select('*').order('created_at', { ascending: false });
    if (error) {
      console.warn('Supabase fetchLeaders error:', error.message);
      return null;
    }
    if (!data || data.length === 0) return [];

    return data.map((row: any) => ({
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      contact: row.contact,
      dob: row.dob || '',
      location: row.location || '',
      leaderType: row.leader_type,
      cellOrPcfName: row.cell_or_pcf_name,
      parentLeaderId: row.parent_leader_id,
      parentLeaderName: row.parent_leader_name,
      isAppointed: row.is_appointed || false,
      downstreamCount: row.downstream_count || 0,
      leaderCode: row.leader_code || undefined,
      church: row.church_name || 'Unassigned',
      promotionStatus: row.promotion_status || 'None',
      photoUrl: row.photo_url || undefined,
      joinedDate: row.created_at?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      initials: (row.full_name || 'LD').split(' ').filter(Boolean).map((n: string) => n ? n[0] : '').join('').toUpperCase().slice(0, 2) || 'LD'
    }));
  } catch (err) {
    console.error('Error in fetchLeadersFromSupabase:', err);
    return null;
  }
}

export async function saveLeaderToSupabase(leader: Leader): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leader.id || '');

    // Route the leader to the church branch they belong to
    const churchId = await resolveChurchId(leader.church);

    const payload: any = {
      full_name: leader.fullName,
      email: leader.email,
      contact: leader.contact,
      dob: leader.dob || null,
      location: leader.location || null,
      leader_type: leader.leaderType,
      cell_or_pcf_name: leader.cellOrPcfName,
      parent_leader_id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leader.parentLeaderId || '')
        ? leader.parentLeaderId
        : null,
      is_appointed: leader.isAppointed || false,
      downstream_count: leader.downstreamCount || 0,
      church_id: churchId,
      church_name: leader.church,
      promotion_status: leader.promotionStatus || 'None',
      photo_url: leader.photoUrl || null,
      leader_code: leader.leaderCode || generateLeaderCode()
    };
    if (isUuid) payload.id = leader.id;

    const { data, error } = isUuid
      ? await client.from('leaders').upsert(payload, { onConflict: 'id' }).select('id, leader_code').maybeSingle()
      : await client.from('leaders').insert(payload).select('id, leader_code').maybeSingle();

    if (error) {
      console.warn('Supabase saveLeader error:', error.message);
      return false;
    }

    // Keep the in-app record aligned with the database identifier
    const newId = (data as any)?.id;
    if (newId && newId !== leader.id) {
      leader.id = newId;
    }
    leader.leaderCode = (data as any)?.leader_code || payload.leader_code;
    return true;
  } catch (err) {
    console.error('Error in saveLeaderToSupabase:', err);
    return false;
  }
}

/** Short scan code printed on a leader's pass, e.g. LDR-4821. */
export function generateLeaderCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `LDR-${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')}`;
}

/**
 * Every leader is also a member. This keeps the member database in step:
 * an existing member record is tagged as a leader, otherwise a new member row
 * is created using the leader's scan code as its ID. Returns the member ID.
 */
export async function syncLeaderAsMember(leader: Leader): Promise<string | null> {
  const client = getSupabase();
  if (!client) return null;

  try {
    const email = (leader.email || '').trim();
    let existingId: string | null = null;

    if (email) {
      const { data } = await client.from('members').select('id').ilike('email', email).maybeSingle();
      existingId = (data as any)?.id || null;
    }
    if (!existingId && leader.fullName) {
      const { data } = await client
        .from('members')
        .select('id, church_name')
        .ilike('full_name', leader.fullName.trim())
        .limit(5);
      const match = (data || []).find(
        (row: any) => (row.church_name || '').toLowerCase() === (leader.church || '').toLowerCase()
      ) || (data || [])[0];
      existingId = (match as any)?.id || null;
    }

    const memberId = existingId || leader.leaderCode || generateLeaderCode();
    const churchId = await resolveChurchId(leader.church);

    const payload: any = {
      id: memberId,
      full_name: leader.fullName,
      email: leader.email || null,
      phone: leader.contact || null,
      dob: leader.dob || null,
      role: 'Leader',
      location: leader.location || null,
      church_id: churchId,
      church_name: leader.church,
      photo_url: leader.photoUrl || null,
      status: 'General Member',
      // Registering as a leader means foundation school is complete.
      foundation_class: 7
    };
    if (!existingId) {
      payload.occupation = 'General';
      payload.education_level = 'Tertiary';
      payload.service_count = 1;
      payload.join_date = leader.joinedDate || new Date().toISOString().slice(0, 10);
      payload.invited_by_name = leader.parentLeaderName || 'Leader Registration';
    }

    const { error } = await client.from('members').upsert(payload, { onConflict: 'id' });
    if (error) {
      console.warn('Supabase syncLeaderAsMember error:', error.message);
      return null;
    }
    return memberId;
  } catch (err) {
    console.error('Error in syncLeaderAsMember:', err);
    return null;
  }
}



export async function deleteLeaderFromSupabase(leaderId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('leaders').delete().eq('id', leaderId);
    if (error) {
      console.warn('Supabase deleteLeader error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in deleteLeaderFromSupabase:', err);
    return false;
  }
}

/**
 * Merges a duplicate leader into a primary leader:
 * 1. Updates the primary leader with consolidated data
 * 2. Re-routes all transferred members to the primary leader
 * 3. Re-routes attendance records and subordinate child leaders
 * 4. Removes the duplicate leader from the database
 */
export async function mergeLeadersInSupabase(
  mergedLeader: Leader,
  duplicateLeaderId: string,
  transferredMembers: Member[],
  transferredAttendance: AttendanceRecord[],
  transferredChildLeaders: Leader[]
): Promise<boolean> {
  try {
    const { rawPortal } = await import('./rawPortal');
    const result: any = await rawPortal({
      action: 'mergeLeaders', primaryId: mergedLeader.id, duplicateId: duplicateLeaderId,
      primary: { email: mergedLeader.email, contact: (mergedLeader as any).contact, location: (mergedLeader as any).location, cellOrPcfName: (mergedLeader as any).cellOrPcfName, fullName: mergedLeader.fullName },
      memberIds: transferredMembers.map((m) => m.id),
      attendanceIds: transferredAttendance.map((a) => a.id),
    });
    if (!result?.success) throw new Error(result?.error?.message || 'Merge failed');
    void transferredChildLeaders;
    return true;
  } catch (err) {
    console.error('Error in mergeLeadersInSupabase:', err);
    return false;
  }
}


// ============================================================================
// 3. ATTENDANCE RECORDS CRUD
// ============================================================================

export async function fetchAttendanceFromSupabase(): Promise<AttendanceRecord[] | null> {
  const client = getSupabase();
  if (!client) return null;
  if (!getPortalToken()) return []; // history is only for signed-in accounts


  try {
    const { data, error } = await client.from('attendance_records').select('*').order('checked_in_at', { ascending: false });
    if (error) {
      console.warn('Supabase fetchAttendance error:', error.message);
      return null;
    }
    if (!data || data.length === 0) return [];

    return data.map((row: any) => ({
      id: row.id,
      memberId: row.member_id,
      memberName: row.member_name,
      memberRole: row.member_role || 'Member',
      serviceType: row.service_type,
      timestamp: row.checked_in_time || '08:30 AM',
      date: row.attendance_date || row.checked_in_at?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      verifiedBy: row.verified_by,
      status: row.status || 'Confirmed',
      church: row.church_name,
      checkInMethod: row.check_in_method || 'QR Scan',
      leaderName: row.leader_name || 'Direct / Self',
      pcfName: row.pcf_name || 'General PCF',
      isLate: Boolean(row.is_late)
    }));
  } catch (err) {
    console.error('Error in fetchAttendanceFromSupabase:', err);
    return null;
  }
}

export async function saveAttendanceToSupabase(
  record: AttendanceRecord,
  options?: { skipOfflineQueue?: boolean }
): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const payload = {
      id: record.id,
      member_id: record.memberId,
      member_name: record.memberName,
      member_role: record.memberRole,
      service_type: record.serviceType,
      church_id: await resolveChurchId(record.church),
      church_name: record.church,
      check_in_method: record.checkInMethod,
      verified_by: record.verifiedBy,
      status: record.status,
      checked_in_time: record.timestamp,
      leader_name: record.leaderName || 'Direct / Self',
      pcf_name: record.pcfName || 'General PCF',
      is_late: Boolean(record.isLate),
      attendance_date: record.date || new Date().toISOString().slice(0, 10),
      checked_in_at: new Date().toISOString()
    };

    // A brand-new member's own record may still be saving when the check-in
    // arrives, so retry briefly instead of silently dropping the attendance.
    let error: any = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      ({ error } = await client.from('attendance_records').upsert(payload, { onConflict: 'id' }));
      if (!error) break;
      const msg = String(error.message || '').toLowerCase();
      if (!msg.includes('foreign key') && !msg.includes('violates')) break;
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
    if (error) {
      console.warn('Supabase saveAttendance error:', error.message);
      const msg = String(error.message || '').toLowerCase();
      if (!options?.skipOfflineQueue && (!navigator.onLine || msg.includes('fetch') || msg.includes('network'))) {
        queueOfflineAttendance(record);
      }
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in saveAttendanceToSupabase:', err);
    if (!options?.skipOfflineQueue) queueOfflineAttendance(record);
    return false;
  }
}

// ---- Offline check-ins: crash-safe transactional queue with daily deduplication.
const notifyOfflineChange = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('cekb-offline-change'));
  }
};

export function getOfflineAttendance(): AttendanceRecord[] {
  return readOfflineQueue();
}

function queueOfflineAttendance(record: AttendanceRecord) {
  enqueueOfflineCheckIn(record, undefined, notifyOfflineChange);
}

let flushing = false;
export async function flushOfflineAttendance(): Promise<number> {
  if (flushing || (typeof navigator !== 'undefined' && !navigator.onLine)) return 0;
  flushing = true;
  try {
    const result = await flushOfflineQueue(
      record => saveAttendanceToSupabase(record, { skipOfflineQueue: true }),
      { onNotify: notifyOfflineChange }
    );
    return result.sent;
  } finally {
    flushing = false;
  }
}

export async function deleteAttendanceFromSupabase(recordId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('attendance_records').delete().eq('id', recordId);
    if (error) {
      console.warn('Supabase deleteAttendance error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in deleteAttendanceFromSupabase:', err);
    return false;
  }
}

export async function deleteChurchAdminFromSupabase(adminEmail: string): Promise<boolean> {
  const email = (adminEmail || '').trim().toLowerCase();
  if (!email) return false;

  const client = getSupabase();
  if (!client) return false;

  try {
    const { error: adminErr } = await client.from('church_admin_accounts').delete().ilike('admin_email', email);
    if (adminErr) console.warn('Supabase deleteChurchAdmin error:', adminErr.message);

    const { error: profileErr } = await client
      .from('user_profiles')
      .delete()
      .ilike('email', email)
      .neq('role', 'Superadmin');
    if (profileErr) console.warn('Supabase deleteChurchAdmin profile error:', profileErr.message);

    return !adminErr;
  } catch (err) {
    console.error('Error in deleteChurchAdminFromSupabase:', err);
    return false;
  }
}


export async function clearTodayAttendanceFromSupabase(todayDate: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const startOfDay = new Date(`${todayDate}T00:00:00.000Z`).toISOString();
    const endOfDay = new Date(`${todayDate}T23:59:59.999Z`).toISOString();

    const { error } = await client
      .from('attendance_records')
      .delete()
      .gte('checked_in_at', startOfDay)
      .lte('checked_in_at', endOfDay);

    if (error) {
      console.warn('Supabase clearTodayAttendance error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in clearTodayAttendanceFromSupabase:', err);
    return false;
  }
}

// ============================================================================
// 4. CHURCHES & BRANCHES CRUD
// ============================================================================

export async function fetchChurchesFromSupabase(): Promise<ChurchBranch[] | null> {
  const client = getSupabase();
  if (!client) return [];

  try {
    const { data, error } = await client.from('churches').select('*').order('name', { ascending: true });
    if (error) {
      console.warn('Supabase fetchChurches error:', error.message);
      return [];
    }
    if (!data || data.length === 0) return [];

    return data.map((row: any) => ({
      id: row.id,
      name: row.name,
      pastor: row.pastor_name || 'Pastor in Charge',
      membersCount: row.members_count || 0,
      status: (row.status as any) || 'Healthy',
      zone: row.zone || 'Zone 1 (Korle Bu)',
      pcfCount: row.pcf_count || 0,
      cellCount: row.cell_count || 0,
      bsctCount: row.bsct_count || 0
    }));
  } catch (err) {
    console.error('Error in fetchChurchesFromSupabase:', err);
    return [];
  }
}

export async function saveChurchToSupabase(church: ChurchBranch): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(church.id);
    const payload: any = {
      name: church.name,
      pastor_name: church.pastor,
      members_count: church.membersCount || 0,
      status: church.status || 'Growing',
      zone: church.zone || 'Zone 1 (Korle Bu)'
    };
    if (isUuid) {
      payload.id = church.id;
    }

    const { error } = await client.from('churches').upsert(payload, { onConflict: 'name' });
    if (error) {
      console.warn('Supabase saveChurch error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in saveChurchToSupabase:', err);
    return false;
  }
}

export async function deleteChurchFromSupabase(
  churchIdOrName: string,
  token?: string | null,
  fallbackRole?: 'Developer' | 'Superadmin',
  churchName?: string,
): Promise<{ success: boolean; error?: string }> {
  const target = (churchIdOrName || '').trim();
  if (!target) return { success: false, error: 'No church was selected.' };

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
  try {
    let response = await rawPortal(
      isUuid ? { action: 'deleteChurch', id: target } : { action: 'deleteChurch', name: target },
      token,
    );
    let deletedName = String(response?.deletedChurch || churchName || (!isUuid ? target : ''));
    const primaryError = typeof response?.error === 'string'
      ? response.error
      : response?.error?.message || response?.message || '';
    const isUnsupportedAction = /unknown request|unknown action/i.test(String(primaryError));

    if (!response?.success && isUnsupportedAction && fallbackRole === 'Developer') {
      response = await rawPortal({
        action: 'devAction',
        op: 'deleteChurch',
        ...(isUuid ? { id: target } : {}),
        ...(churchName || !isUuid ? { name: churchName || target } : {}),
      }, token);
      deletedName = String(response?.deletedChurch || deletedName);
    } else if (!response?.success && isUnsupportedAction && fallbackRole === 'Superadmin') {
      const filters = isUuid
        ? [{ op: 'eq', column: 'id', value: target }]
        : [{ op: 'ilike', column: 'name', value: target }];
      const legacyResult = await rawPortal({
        action: 'query',
        table: 'churches',
        op: 'delete',
        filters,
      }, token);
      const verification = legacyResult?.error
        ? null
        : await rawPortal({
          action: 'query',
          table: 'churches',
          op: 'select',
          columns: 'id',
          filters,
        }, token);
      if (verification && Array.isArray(verification.data) && verification.data.length === 0) {
        response = { success: true, deletedChurch: deletedName };
      } else {
        response = {
          success: false,
          error: legacyResult?.error?.message ||
            'The previous server could not confirm deletion. Apply migration 20261013133000_fix_church_deletion_service_types.sql and deploy the latest portal-db function.',
        };
      }
    }

    if (!response?.success) {
      const serverError = typeof response?.error === 'string'
        ? response.error
        : response?.error?.message || response?.message || '';
      const normalizedError = String(serverError);
      const lowerError = normalizedError.toLowerCase();
      let message = normalizedError || 'The server rejected the delete request.';
      if (lowerError.includes('unknown request') || lowerError.includes('unknown action')) {
        message = 'The deployed portal-db function does not support church deletion. Deploy the latest Supabase function, then retry.';
      } else if (lowerError.includes('service_types') && lowerError.includes('church_name')) {
        message = 'The database still has the old church-deletion trigger. Apply migration 20261013133000_fix_church_deletion_service_types.sql in the Supabase SQL Editor, then retry.';
      }
      console.error('Church deletion was rejected:', normalizedError || message);
      return { success: false, error: message };
    }

    return { success: true };
  } catch (err) {
    console.error('Error in deleteChurchFromSupabase:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Could not reach the server. Check the portal-db Edge Function logs and retry.',
    };
  }
}

// ============================================================================
// 5. CHURCH ADMIN ACCOUNTS CRUD & PERSISTENCE
// ============================================================================

export async function fetchChurchAdminsFromSupabase(): Promise<ChurchAdminAccount[] | null> {
  const client = getSupabase();
  if (!client) return [];

  try {
    const adminMap = new Map<string, ChurchAdminAccount>();

    // 1. Fetch from church_admin_accounts table
    const { data: adminData, error: adminErr } = await client
      .from('church_admin_accounts')
      .select('*')
      .order('created_at', { ascending: false });

    if (!adminErr && adminData) {
      adminData.forEach((row: any) => {
        const email = (row.admin_email || '').toLowerCase().trim();
        if (email) {
          adminMap.set(email, {
            id: row.id || `ADM-${Date.now()}`,
            adminName: row.admin_name || 'Admin',
            adminEmail: row.admin_email,
            adminPhone: row.admin_phone || '+233 24 000 0000',
            churchName: row.church_name || '',
            zone: row.zone || 'Zone 1 (Korle Bu)',
            joinedDate: row.created_at?.slice(0, 10) || new Date().toISOString().slice(0, 10),
            status: 'Active',
            photoUrl: row.photo_url || undefined
          });
        }
      });
    }

    // 2. Fetch from user_profiles table
    const { data: userData, error: userErr } = await client
      .from('user_profiles')
      .select('*')
      .order('created_at', { ascending: false });

    if (!userErr && userData) {
      userData.forEach((row: any) => {
        const email = (row.email || '').toLowerCase().trim();
        if (email && (row.role === 'Church Admin' || row.role === 'Superadmin' || row.role === 'Church Pastor')) {
          const existing = adminMap.get(email);
          adminMap.set(email, {
            id: row.id || existing?.id || `ADM-${Date.now()}`,
            adminName: row.full_name || row.username || existing?.adminName || 'Admin',
            adminEmail: row.email,
            adminPhone: existing?.adminPhone || '+233 24 000 0000',
            churchName: row.role === 'Superadmin' ? '' : (row.church_name || existing?.churchName || ''),
            zone: row.zone || existing?.zone || 'Zone 1 (Korle Bu)',
            joinedDate: row.created_at?.slice(0, 10) || existing?.joinedDate || new Date().toISOString().slice(0, 10),
            status: 'Active',
            photoUrl: row.avatar_url || existing?.photoUrl
          });
        }
      });
    }

    return Array.from(adminMap.values());
  } catch (err) {
    console.error('Error in fetchChurchAdminsFromSupabase:', err);
    return [];
  }
}

export async function saveChurchAdminToSupabase(admin: ChurchAdminAccount): Promise<boolean> {
  const email = (admin.adminEmail || '').trim().toLowerCase();
  const passwordToStore = admin.password?.trim() || '';
  // Passwords are never cached on the device; the server scrambles them on save.

  const client = getSupabase();
  if (!client) return false;

  try {
    const rawUsername = email.split('@')[0] || `admin_${Date.now().toString().slice(-4)}`;

    // 2. Fetch church ID if present
    let churchId: string | null = null;
    try {
      const { data: churchRows } = await client
        .from('churches')
        .select('id')
        .ilike('name', admin.churchName.trim())
        .limit(1);

      if (churchRows && churchRows.length > 0) {
        churchId = churchRows[0].id;
      }
    } catch (cErr) { }

    // 3. Upsert into user_profiles
    const userPayload: any = {
      username: rawUsername,
      email: email,
      full_name: admin.adminName,
      role: admin.accountRole || 'Church Admin',
      church_name: admin.churchName,
      zone: admin.zone || 'Zone 1 (Korle Bu)',
      avatar_url: admin.photoUrl || null
    };
    if (churchId) {
      userPayload.church_id = churchId;
    }
    // Only set the password when one was actually provided — otherwise an
    // existing account's password would be wiped out by the upsert.
    if (passwordToStore) {
      userPayload.password_hash = passwordToStore;
    }

    const { error: userErr } = await client.from('user_profiles').upsert(userPayload, { onConflict: 'email' });
    if (userErr) {
      console.warn('Supabase saveChurchAdmin user_profiles warning:', userErr.message);
      // If username collided with existing, use timestamp suffix
      if (userErr.message?.includes('username') || userErr.message?.includes('23505')) {
        userPayload.username = `${rawUsername}_${Date.now().toString().slice(-4)}`;
        await client.from('user_profiles').upsert(userPayload, { onConflict: 'email' });
      }
    }

    // 4. Upsert into church_admin_accounts table (check existing by email first to avoid duplicate primary key errors)
    let adminIdToUse = admin.id || `ADM-${Date.now().toString().slice(-4)}`;
    try {
      const { data: existingAdminRow } = await client
        .from('church_admin_accounts')
        .select('id')
        .eq('admin_email', email)
        .maybeSingle();
      if (existingAdminRow?.id) {
        adminIdToUse = existingAdminRow.id;
      }
    } catch (e) { }

    const adminPayload: any = {
      id: adminIdToUse,
      church_name: admin.churchName,
      admin_name: admin.adminName,
      admin_email: email,
      admin_phone: admin.adminPhone || '+233 24 000 0000',
      zone: admin.zone || 'Zone 1 (Korle Bu)',
      role: admin.accountRole || 'Church Admin',
      photo_url: admin.photoUrl || null
    };
    if (passwordToStore) {
      adminPayload.password = passwordToStore;
    }

    const { error: adminErr } = await client.from('church_admin_accounts').upsert(adminPayload, { onConflict: 'id' });
    if (adminErr) {
      console.warn('Supabase saveChurchAdmin church_admin_accounts warning:', adminErr.message);
    }

    return true;
  } catch (err) {
    console.error('Error in saveChurchAdminToSupabase:', err);
    return false;
  }
}

// ============================================================================
// 5a. AUDIT LOG LOGGER ENGINE (DEDUPLICATED & CAPPED AT 10)
// ============================================================================

// Memory cache to prevent duplicate rapid inserts within 3 seconds
const recentAuditLogSignatures = new Set<string>();

export async function saveAuditLogToSupabase(log: {
  id?: string;
  action: string;
  timestamp?: string;
  icon?: string;
  user?: string;
  church?: string;
  category?: string;
}): Promise<boolean> {
  const actor = log.user || 'System';
  const action = (log.action || '').trim();
  const signature = `${actor}__${action}__${log.church || ''}`;

  // Prevent duplicate log within 3 seconds
  if (recentAuditLogSignatures.has(signature)) {
    return true;
  }
  recentAuditLogSignatures.add(signature);
  setTimeout(() => {
    recentAuditLogSignatures.delete(signature);
  }, 4000);

  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('audit_logs').insert({
      actor: actor,
      action: action,
      category: log.category || 'System',
      icon: log.icon || 'info',
      church_name: log.church || null
    });
    if (error) {
      console.warn('Supabase saveAuditLog error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in saveAuditLogToSupabase:', err);
    return false;
  }
}

// ============================================================================
// 5b. REAL DATABASE AUTHENTICATION & VALIDATION ENGINE
// ============================================================================

export interface AuthResult {
  success: boolean;
  user?: {
    id: string;
    name: string;
    role: AuthSessionUser['role'];
    church: string;
    zone: string;
    email: string;
    phone?: string;
    avatar: string;
  };
  error?: string;
  otpEmail?: string;
}

export async function authenticateUserWithDatabase(
  identifier: string,
  passwordPlain: string,
  selectedRole?: 'Superadmin' | 'Church Admin',
  localFallbackAdmins?: ChurchAdminAccount[],
  localFallbackChurches?: ChurchBranch[],
  otp?: string
): Promise<AuthResult> {
  const trimmedId = identifier.trim();
  const trimmedPassword = passwordPlain.trim();

  if (!trimmedId) {
    return { success: false, error: 'Please enter your administrator Email or Username.' };
  }
  if (!trimmedPassword) {
    return { success: false, error: 'Please enter your password.' };
  }

  const response = await rawPortal({
    action: 'login',
    identifier: trimmedId,
    password: trimmedPassword,
    role: selectedRole,
    otp,
  }, null);

  if (!response?.success || !response.user) {
    const errMsg =
      typeof response?.error === 'string'
        ? response.error
        : response?.error?.message || 'Incorrect email or password. Please check your details and try again.';
    return {
      success: false,
      error: errMsg,
      otpEmail: response?.email,
    };
  }

  const account = response.user;
  const authenticatedUser: AuthSessionUser = {
    id: account.id,
    name: account.name || '',
    role: account.role,
    church: account.church || '',
    zone: account.zone || '',
    avatar: account.avatar || '',
    email: account.email || trimmedId,
    phone: account.phone || '',
  };
  if (response.token) setPortalToken(response.token);
  saveStoredSession(authenticatedUser);
  return { success: true, user: authenticatedUser };
}


// ============================================================================
// 6. PROMOTION QUEUE CRUD
// ============================================================================

export async function fetchPromotionQueueFromSupabase(): Promise<PromotionQueueItem[] | null> {
  const client = getSupabase();
  if (!client) return null;

  try {
    const { data, error } = await client.from('promotion_queue').select('*').order('flagged_at', { ascending: false });
    if (error) {
      console.warn('Supabase fetchPromotionQueue error:', error.message);
      return null;
    }
    if (!data || data.length === 0) return [];

    return data
      .filter((row: any) => (row.status || 'Pending') === 'Pending')
      .map((row: any) => ({
        id: row.id,
        leaderId: row.leader_id,
        leaderName: row.member_name || row.leader_name || 'Leader',
        memberId: row.member_id || undefined,
        church: row.church_name || 'Unassigned',
        currentRole: row.current_leader_role,
        targetRole: row.target_role,
        downstreamCount: row.downstream_count || 0,
        flaggedAt: (row.flagged_at || new Date().toISOString()).slice(0, 10),
        reason: row.reason,
        requestedBy: row.requested_by || undefined,
        status: row.status || 'Pending'
      }));
  } catch (err) {
    console.error('Error in fetchPromotionQueueFromSupabase:', err);
    return null;
  }
}

/**
 * A branch admin proposes that a member (or existing leader) takes on a leader
 * role. Nothing changes until the group account approves it.
 */
export async function requestPromotionInSupabase(request: {
  memberId?: string;
  memberName: string;
  leaderId?: string;
  church: string;
  currentRole: string;
  targetRole: string;
  reason: string;
  requestedBy: string;
}): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const churchId = await resolveChurchId(request.church);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.leaderId || '');
    const { error } = await client.from('promotion_queue').insert({
      leader_id: isUuid ? request.leaderId : null,
      member_id: request.memberId || null,
      member_name: request.memberName,
      church_id: churchId,
      church_name: request.church,
      current_leader_role: request.currentRole,
      target_role: request.targetRole,
      reason: request.reason,
      requested_by: request.requestedBy,
      status: 'Pending'
    });
    if (error) {
      console.warn('Supabase requestPromotion error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in requestPromotionInSupabase:', err);
    return false;
  }
}

export async function confirmPromotionInSupabase(promotionId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('promotion_queue').delete().eq('id', promotionId);
    if (error) {
      console.warn('Supabase confirmPromotion error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in confirmPromotionInSupabase:', err);
    return false;
  }
}

/** The group account turns down a promotion request. */
export async function declinePromotionInSupabase(promotionId: string): Promise<boolean> {
  return confirmPromotionInSupabase(promotionId);
}

// ============================================================================
// 7. SYSTEM AUDIT LOGS CRUD (CAPPED AT 10 & DEDUPLICATED)
// ============================================================================

export async function fetchAuditLogsFromSupabase(limit = 10): Promise<AuditLogItem[] | null> {
  const client = getSupabase();
  if (!client) return null;
  if (!getPortalToken()) return []; // activity history is only for signed-in accounts


  try {
    const { data, error } = await client
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.max(limit, 20)); // fetch slightly more to allow accurate deduplication

    if (error) {
      console.warn('Supabase fetchAuditLogs error:', error.message);
      return null;
    }
    if (!data || data.length === 0) return [];

    // Deduplicate logs based on actor + action signature
    const seenSignatures = new Set<string>();
    const deduplicated: AuditLogItem[] = [];

    for (const row of data) {
      const sig = `${(row.actor || '').toLowerCase().trim()}__${(row.action || '').toLowerCase().trim()}`;
      if (!seenSignatures.has(sig)) {
        seenSignatures.add(sig);
        deduplicated.push({
          id: `log-${row.id}`,
          action: row.action,
          timestamp: row.created_at?.slice(0, 19).replace('T', ' ') + ' UTC',
          icon: row.icon || 'info',
          user: row.actor || 'System',
          church: row.church_name || 'Group HQ',
          category: row.category || 'System'
        });
      }
      if (deduplicated.length >= 10) break; // Strict cap of 10 items
    }

    return deduplicated;
  } catch (err) {
    console.error('Error in fetchAuditLogsFromSupabase:', err);
    return null;
  }
}

// ============================================================================
// 7b. GLOBAL SERVICE PROGRAMS CRUD (PERSISTED TO SUPABASE)
// ============================================================================

export async function fetchServiceTypesFromSupabase(): Promise<string[]> {
  const defaultServices = ['Sunday Service', 'Midweek Service', 'Special Service'];
  const client = getSupabase();
  if (!client) return defaultServices;

  try {
    const { data, error } = await client
      .from('service_types')
      .select('name')
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    if (error || !data || data.length === 0) {
      return defaultServices;
    }

    return data.map((r: any) => r.name);
  } catch (err) {
    console.warn('Error in fetchServiceTypesFromSupabase:', err);
    return defaultServices;
  }
}

export async function fetchServiceSchedulesFromSupabase(): Promise<ServiceSchedule[]> {
  const defaults: ServiceSchedule[] = [
    { name: 'Sunday Service', startTime: '08:00', lateAfterMinutes: 15, isActive: true },
    { name: 'Midweek Service', startTime: '18:00', lateAfterMinutes: 15, isActive: true },
    { name: 'Special Service', startTime: null, lateAfterMinutes: 15, isActive: true },
  ];
  const client = getSupabase();
  if (!client) return defaults;
  try {
    const { data, error } = await client
      .from('service_types')
      .select('id, name, is_active, start_time, late_after_minutes')
      .eq('is_active', true)
      .order('created_at', { ascending: true });
    if (error || !data || data.length === 0) return defaults;
    return data.map((r: any) => ({
      id: r.id,
      name: r.name,
      startTime: r.start_time || null,
      lateAfterMinutes: r.late_after_minutes !== undefined && r.late_after_minutes !== null ? Number(r.late_after_minutes) : 15,
      isActive: r.is_active !== false,
    }));
  } catch {
    return defaults;
  }
}

export interface ServiceTypeEntry {
  id: string;
  name: string;
  description?: string | null;
  churchId?: string | null;
  churchName?: string | null;
  isGlobal: boolean;
  startTime?: string | null;
  lateAfterMinutes: number;
}

export interface ServiceTypeCatalog {
  global: ServiceTypeEntry[];
  byChurchId: Record<string, ServiceTypeEntry[]>;
  byChurchName: Record<string, ServiceTypeEntry[]>;
  all: ServiceTypeEntry[];
}

export async function fetchServiceTypeCatalogFromSupabase(): Promise<ServiceTypeCatalog> {
  const defaultGlobal: ServiceTypeEntry[] = [
    { id: 'default-sunday', name: 'Sunday Service', isGlobal: true, startTime: '08:00', lateAfterMinutes: 15 },
    { id: 'default-midweek', name: 'Midweek Service', isGlobal: true, startTime: '18:00', lateAfterMinutes: 15 },
    { id: 'default-special', name: 'Special Service', isGlobal: true, startTime: null, lateAfterMinutes: 15 },
  ];
  const fallback: ServiceTypeCatalog = { global: defaultGlobal, byChurchId: {}, byChurchName: {}, all: defaultGlobal };

  try {
    const res = await rawPortal({ action: 'publicServiceTypes' });
    if (res?.success && Array.isArray(res.all)) {
      return {
        global: Array.isArray(res.global) && res.global.length > 0 ? res.global : defaultGlobal,
        byChurchId: res.byChurchId || {},
        byChurchName: res.byChurchName || {},
        all: res.all.length > 0 ? res.all : defaultGlobal,
      };
    }
  } catch {
    // Fallback to direct table read below
  }

  const client = getSupabase();
  if (!client) return fallback;
  try {
    const { data, error } = await client
      .from('service_types')
      .select('id, church_id, name, description, is_global, is_active, start_time, late_after_minutes')
      .eq('is_active', true)
      .order('created_at', { ascending: true });
    if (error || !data || data.length === 0) return fallback;

    const global: ServiceTypeEntry[] = [];
    const byChurchId: Record<string, ServiceTypeEntry[]> = {};
    const all: ServiceTypeEntry[] = [];
    for (const r of data as any[]) {
      const churchId = r.church_id ? String(r.church_id) : null;
      const item: ServiceTypeEntry = {
        id: r.id,
        name: r.name,
        description: r.description || null,
        churchId,
        isGlobal: Boolean(r.is_global || !churchId),
        startTime: r.start_time || null,
        lateAfterMinutes: r.late_after_minutes !== undefined && r.late_after_minutes !== null ? Number(r.late_after_minutes) : 15,
      };
      all.push(item);
      if (item.isGlobal) {
        global.push(item);
      } else if (churchId) {
        if (!byChurchId[churchId]) byChurchId[churchId] = [];
        byChurchId[churchId].push(item);
      }
    }
    return {
      global: global.length > 0 ? global : defaultGlobal,
      byChurchId,
      byChurchName: {},
      all: all.length > 0 ? all : defaultGlobal,
    };
  } catch {
    return fallback;
  }
}

export async function addChurchServiceType(params: {
  name: string;
  description?: string;
  startTime?: string;
  lateAfterMinutes?: number;
  churchId?: string;
  isGlobal?: boolean;
}): Promise<{ ok: boolean; serviceType?: ServiceTypeEntry; error?: string }> {
  try {
    const res = await rawPortal({
      action: 'addChurchServiceType',
      name: params.name.trim(),
      description: params.description?.trim() || undefined,
      startTime: params.startTime || undefined,
      lateAfterMinutes: params.lateAfterMinutes ?? 15,
      churchId: params.churchId,
      isGlobal: params.isGlobal,
    });
    if (res?.success && res.serviceType) {
      const r = res.serviceType;
      return {
        ok: true,
        serviceType: {
          id: r.id,
          name: r.name,
          description: r.description || null,
          churchId: r.church_id || null,
          isGlobal: Boolean(r.is_global),
          startTime: r.start_time || null,
          lateAfterMinutes: Number(r.late_after_minutes ?? 15) || 0,
        },
      };
    }
    return {
      ok: false,
      error: res?.error?.message || res?.error || 'Could not add service program.',
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Could not add service program.' };
  }
}

export async function deleteChurchServiceType(params: {
  id?: string;
  name?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await rawPortal({
      action: 'deleteChurchServiceType',
      id: params.id,
      name: params.name,
    });
    if (res?.success) return { ok: true };
    return { ok: false, error: res?.error?.message || res?.error || 'Could not remove service program.' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Could not remove service program.' };
  }
}

export async function saveServiceTypeToSupabase(name: string, description?: string): Promise<boolean> {
  const trimmed = name.trim();
  if (!trimmed) return false;

  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('service_types').upsert({
      name: trimmed,
      description: description || 'Global Church Service Program',
      is_active: true
    }, { onConflict: 'name' });

    if (error) {
      console.warn('Supabase saveServiceType error:', error.message);
      return false;
    }

    await saveAuditLogToSupabase({
      action: `Created new global service program: "${trimmed}"`,
      icon: 'tune',
      user: 'Group Pastor',
      category: 'System'
    });

    return true;
  } catch (err) {
    console.error('Error in saveServiceTypeToSupabase:', err);
    return false;
  }
}

export async function deleteServiceTypeFromSupabase(name: string): Promise<boolean> {
  const trimmed = name.trim();
  if (!trimmed) return false;

  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client.from('service_types').update({ is_active: false }).eq('name', trimmed);
    if (error) {
      console.warn('Supabase deleteServiceType error:', error.message);
      return false;
    }
    
    await saveAuditLogToSupabase({
      action: `Archived global service program: "${trimmed}"`,
      icon: 'delete',
      user: 'Group Pastor',
      category: 'System'
    });

    return true;
  } catch (err) {
    console.error('Error in deleteServiceTypeFromSupabase:', err);
    return false;
  }
}

// ============================================================================
// 7c. SUPERADMIN HQ & GROUP PROFILE & SETTINGS PERSISTENCE
// ============================================================================

export interface SuperadminProfile {
  id: string;
  name: string;
  email: string;
  phone?: string;
  churchName: string;
  zone?: string;
  photoUrl?: string;
}

export async function fetchSuperadminProfileFromSupabase(email: string): Promise<SuperadminProfile | null> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return null;
  const client = getSupabase();

  if (client) {
    try {
      const { data: userData, error: userErr } = await client
        .from('user_profiles')
        .select('*')
        .ilike('email', normalizedEmail)
        .eq('role', 'Superadmin')
        .maybeSingle();

      if (!userErr && userData) {
        const profile: SuperadminProfile = {
          id: userData.id,
          name: userData.full_name || '',
          email: userData.email || normalizedEmail,
          phone: userData.phone || '',
          churchName: userData.church_name || '',
          zone: userData.zone || '',
          photoUrl: userData.avatar_url || ''
        };
        return profile;
      }
    } catch (err) {
      console.error('Error fetching Superadmin profile from Supabase:', err);
    }
  }
  return null;
}

export async function saveSuperadminProfileToSupabase(profile: {
  id?: string;
  name: string;
  email: string;
  phone?: string;
  churchName: string;
  zone?: string;
  photoUrl?: string;
}): Promise<boolean> {
  const response = await rawPortal({
    action: 'updateGroupProfile',
    profile: {
      name: profile.name.trim(),
      email: profile.email.trim().toLowerCase(),
      phone: profile.phone?.trim() || '',
      churchName: profile.churchName.trim(),
      zone: profile.zone?.trim() || '',
      photoUrl: profile.photoUrl || '',
    },
  });
  if (!response?.success) {
    console.error('Could not update the signed-in Group Pastor profile:', response?.error?.message || response?.error);
    return false;
  }
  const session = getStoredSession();
  if (session) {
    saveStoredSession({
      ...session,
      name: profile.name.trim(),
      email: profile.email.trim().toLowerCase(),
      phone: profile.phone?.trim(),
      church: profile.churchName.trim(),
      zone: profile.zone?.trim() || '',
      avatar: profile.photoUrl || session.avatar,
    });
  }
  return true;
}

export async function saveAllAdminSettingsToSupabase(settings: {
  securityCode?: string;
  hqEmail?: string;
  pastorName?: string;
  churchName?: string;
  hqChurchName?: string;
  zone?: string;
  hqZone?: string;
  pastorPhone?: string;
  globalServices?: string[];
  serviceTypes?: string[];
  autoPassDownload?: boolean;
  scannerSound?: boolean;
  autoPromoteFirstTimers?: boolean;
  promotionServicesCount?: number;
  autoBackupEnabled?: boolean;
}): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const servicesToSave = settings.serviceTypes || settings.globalServices || [];
    await client.from('admin_settings').upsert({
      setting_key: 'global_system_config',
      setting_value: {
        ...settings,
        globalServices: servicesToSave,
        updated_at: new Date().toISOString()
      }
    }, { onConflict: 'setting_key' });

    if (servicesToSave.length > 0) {
      for (const srv of servicesToSave) {
        await saveServiceTypeToSupabase(srv);
      }
    }

    return true;
  } catch (err) {
    console.error('Error in saveAllAdminSettingsToSupabase:', err);
    return false;
  }
}

/**
 * Dispatches a password recovery email via Supabase Auth
 */
export async function sendPasswordResetEmail(email: string): Promise<{ success: boolean; message: string; link?: string }> {
  const client = getSupabase();
  if (!client) {
    return { success: false, message: 'Cannot reach the system right now. Please try again shortly.' };
  }
  const trimmedEmail = email.trim();
  if (!trimmedEmail || !trimmedEmail.includes('@')) {
    return { success: false, message: 'Please provide a valid email address.' };
  }
  try {
    const { data, error } = await client.functions.invoke('password-reset', {
      body: {
        action: 'request',
        email: trimmedEmail,
        origin: typeof window !== 'undefined' ? window.location.origin : ''
      }
    });
    if (error) {
      return { success: false, message: error.message || 'Could not start the password reset.' };
    }
    const res = data as any;
    return {
      success: !!res?.success,
      message: res?.message || 'Please check your email for the reset link.',
      link: res?.link
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Could not start the password reset.' };
  }
}

/**
 * Sends (or resends) the email verification link a branch admin needs before
 * they are allowed to sign in.
 */
export async function sendAdminVerificationEmail(
  email: string,
  name?: string,
  isSignup = false
): Promise<{ success: boolean; message: string; link?: string; alreadyVerified?: boolean }> {
  const client = getSupabase();
  if (!client) {
    return { success: false, message: 'Cannot reach the system right now. Please try again shortly.' };
  }
  const trimmedEmail = (email || '').trim();
  if (!trimmedEmail || !trimmedEmail.includes('@')) {
    return { success: false, message: 'Please provide a valid email address.' };
  }
  try {
    const { data, error } = await client.functions.invoke('verify-email', {
      body: {
        action: 'send',
        email: trimmedEmail,
        name: name || '',
        signup: isSignup,
        origin: typeof window !== 'undefined' ? window.location.origin : ''
      }
    });
    if (error) {
      return { success: false, message: error.message || 'Could not send the verification email.' };
    }
    const res = data as any;
    return {
      success: !!res?.success,
      message: res?.message || 'Please check your email for the verification link.',
      link: res?.link,
      alreadyVerified: !!res?.alreadyVerified
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Could not send the verification email.' };
  }
}

export async function confirmPasswordReset(token: string, password: string): Promise<{ success: boolean; message: string }> {
  const client = getSupabase();
  if (!client) {
    return { success: false, message: 'Cannot reach the system right now. Please try again shortly.' };
  }
  try {
    const { data, error } = await client.functions.invoke('password-reset', {
      body: { action: 'confirm', token, password }
    });
    if (error) {
      return { success: false, message: error.message || 'Could not change the password.' };
    }
    const res = data as any;
    return { success: !!res?.success, message: res?.message || 'Password updated.' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Could not change the password.' };
  }
}



/**
 * Notifies the church's registered admin by email that a member just self
 * checked in, via the `send-attendance-email` edge function (Resend-backed).
 * Best-effort: failures here should never block the attendance flow itself.
 */
export async function sendAttendanceEmailToChurchAdmin(params: {
  churchName: string;
  memberName: string;
  memberId: string;
  serviceType: string;
  timestamp: string;
  qrPassBase64?: string;
}): Promise<{ success: boolean; error?: string }> {
  const client = getSupabase();
  if (!client) {
    return { success: false, error: 'Database connection is not initialized.' };
  }

  try {
    const { data, error } = await client.functions.invoke('send-attendance-email', {
      body: params,
    });

    if (error) {
      console.warn('send-attendance-email edge function error:', error.message);
      return { success: false, error: error.message };
    }

    if (data && data.success === false) {
      console.warn('send-attendance-email returned failure:', data.error);
      return { success: false, error: data.error };
    }

    return { success: true };
  } catch (err: any) {
    console.error('Error invoking send-attendance-email:', err);
    return { success: false, error: err?.message || 'Failed to notify church admin by email.' };
  }
}

// ============================================================================
// 8. ANNOUNCEMENTS / BROADCASTS CRUD
// ============================================================================

export async function saveAnnouncementToSupabase(title: string, message: string, targetAudience: string, sender: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;

  try {
    const payload = {
      title,
      message,
      target_audience: targetAudience
    };

    const { error } = await client.from('announcements').insert(payload);
    if (error) {
      console.warn('Supabase saveAnnouncement error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Error in saveAnnouncementToSupabase:', err);
    return false;
  }
}

// ============================================================================
// 9. FULL LOCAL DATA PUSH / SYNC TO LIVE SUPABASE
// ============================================================================

export async function pushAllLocalDataToSupabase(
  churches: ChurchBranch[],
  churchAdmins: ChurchAdminAccount[],
  leaders: Leader[],
  members: Member[],
  attendance: AttendanceRecord[]
): Promise<{ success: boolean; pushedCount: { churches: number; leaders: number; members: number; attendance: number }; error?: string }> {
  const client = getSupabase();
  if (!client) {
    return { success: false, pushedCount: { churches: 0, leaders: 0, members: 0, attendance: 0 }, error: 'Client not initialized' };
  }

  let churchesPushed = 0;
  let leadersPushed = 0;
  let membersPushed = 0;
  let attendancePushed = 0;

  try {
    // 1. Push Churches
    for (const church of churches) {
      const ok = await saveChurchToSupabase(church);
      if (ok) churchesPushed++;
    }

    // 2. Push Admins
    for (const admin of churchAdmins) {
      await saveChurchAdminToSupabase(admin);
    }

    // 3. Push Leaders
    for (const leader of leaders) {
      const ok = await saveLeaderToSupabase(leader);
      if (ok) leadersPushed++;
    }

    // 4. Push Members
    for (const member of members) {
      const ok = await saveMemberToSupabase(member);
      if (ok) membersPushed++;
    }

    // 5. Push Attendance
    for (const att of attendance) {
      const ok = await saveAttendanceToSupabase(att);
      if (ok) attendancePushed++;
    }

    // Log the sync action in Supabase
    await saveAuditLogToSupabase({
      id: `log-${Date.now()}`,
      action: `Synchronized full project dataset to Supabase PostgreSQL (${membersPushed} members, ${leadersPushed} leaders, ${churchesPushed} churches)`,
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      icon: 'cloud_sync',
      user: 'Administrator',
      category: 'System'
    });

    return {
      success: true,
      pushedCount: {
        churches: churchesPushed,
        leaders: leadersPushed,
        members: membersPushed,
        attendance: attendancePushed
      }
    };
  } catch (err: any) {
    console.error('Error in pushAllLocalDataToSupabase:', err);
    return {
      success: false,
      pushedCount: {
        churches: churchesPushed,
        leaders: leadersPushed,
        members: membersPushed,
        attendance: attendancePushed
      },
      error: err?.message || 'Failed to sync with Supabase tables.'
    };
  }
}

// ---------- Member photos (optional profile picture) ----------
// The bucket is private, so we store the object path on the member row and
// mint short-lived signed URLs when a photo needs to be shown.
export async function uploadProfilePhoto(folder: string, file: File): Promise<string | null> {
  const client = getSupabase();
  if (!client) return null;
  try {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const safeFolder = (folder || 'profile').replace(/[^a-zA-Z0-9._-]/g, '-');
    const path = `${safeFolder}/${Date.now()}.${ext}`;
    const { error } = await client.storage.from('member-photos').upload(path, file, {
      upsert: true,
      contentType: file.type || undefined
    });
    if (error) {
      console.warn('uploadProfilePhoto error:', error.message);
      return null;
    }
    return path;
  } catch (err) {
    console.error('Error in uploadProfilePhoto:', err);
    return null;
  }
}

export async function getProfilePhotoFolder(email: string): Promise<string> {
  const bytes = new TextEncoder().encode(email.trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `profile-${hash.slice(0, 32)}`;
}

export async function updateProfilePhotoInSupabase(path: string): Promise<boolean> {
  const response = await rawPortal({ action: 'updateProfilePhoto', path });
  if (!response?.success) {
    console.error('Could not update the signed-in account photo:', response?.error?.message || response?.error);
    return false;
  }
  return true;
}

export async function uploadMemberPhoto(memberId: string, file: File): Promise<string | null> {
  const client = getSupabase();
  if (!client) return null;
  try {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${memberId}/${Date.now()}.${ext}`;
    const { error } = await client.storage.from('member-photos').upload(path, file, {
      upsert: true,
      contentType: file.type || undefined
    });
    if (error) {
      console.warn('uploadMemberPhoto error:', error.message);
      return null;
    }
    return path;
  } catch (err) {
    console.error('Error in uploadMemberPhoto:', err);
    return null;
  }
}

const signedPhotoCache = new Map<string, string>();
export async function getMemberPhotoUrl(path?: string): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http') || path.startsWith('data:')) return path;
  if (signedPhotoCache.has(path)) return signedPhotoCache.get(path)!;
  const client = getSupabase();
  if (!client) return null;
  try {
    const { data } = await client.storage.from('member-photos').createSignedUrl(path, 60 * 60);
    const url = (data as any)?.signedUrl || null;
    if (url) signedPhotoCache.set(path, url);
    return url;
  } catch {
    return null;
  }
}

// ---------- Absentees & follow-up ----------
export interface AbsenceRecord {
  id: string;
  memberId: string;
  memberName: string;
  church: string;
  serviceType: string;
  serviceDate: string;
  reason?: string;
  note?: string;
  followUpStatus?: FollowUpStatus;
  assignedLeaderId?: string;
  assignedLeaderName?: string;
  recordedBy?: string;
}

export async function fetchAbsenceRecords(): Promise<AbsenceRecord[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('absence_records')
      .select('*')
      .order('service_date', { ascending: false });
    if (error) {
      console.warn('fetchAbsenceRecords error:', error.message);
      return [];
    }
    return (data || []).map((row: any) => {
      const decoded = decodeFollowUpNote(row.note, row.follow_up_status);
      return {
        id: row.id,
        memberId: row.member_id,
        memberName: row.member_name,
        church: row.church_name || 'Unassigned',
        serviceType: row.service_type,
        serviceDate: row.service_date,
        reason: row.reason || undefined,
        note: decoded.note || undefined,
        followUpStatus: decoded.status,
        assignedLeaderId: row.assigned_leader_id || undefined,
        assignedLeaderName: row.assigned_leader_name || undefined,
        recordedBy: row.recorded_by || undefined,
      };
    });
  } catch {
    return [];
  }
}

export async function saveAbsenceFollowUp(entry: {
  memberId: string;
  memberName: string;
  church: string;
  serviceType: string;
  serviceDate: string;
  reason: string;
  note?: string;
  followUpStatus?: FollowUpStatus;
  assignedLeaderId?: string;
  assignedLeaderName?: string;
  recordedBy?: string;
}): Promise<boolean> {
  try {
    const token = getPortalToken();
    const res = await rawPortal({
      action: 'saveAbsenceFollowUp',
      memberId: entry.memberId,
      memberName: entry.memberName,
      church: entry.church,
      serviceType: entry.serviceType,
      serviceDate: entry.serviceDate,
      reason: entry.reason,
      note: entry.note || '',
      followUpStatus: entry.followUpStatus || 'Pending',
      assignedLeaderId: entry.assignedLeaderId,
      assignedLeaderName: entry.assignedLeaderName,
      recordedBy: entry.recordedBy,
    }, token);
    if (res?.success) return true;
    console.warn('saveAbsenceFollowUp error:', res?.error?.message || res?.error);
    return false;
  } catch (err) {
    console.error('Error in saveAbsenceFollowUp:', err);
    return false;
  }
}

// ============================================================================
// BULK QR PASS EMAILS + SPREADSHEET IMPORT
// ============================================================================

export interface QrPassRecipient {
  id: string;
  name: string;
  email: string;
  church?: string;
  role?: string;
}

export interface QrPassEmailResult {
  success: boolean;
  sent: number;
  skipped: number;
  failed: number;
  error?: string;
}

/** Emails each person their attendance code. Safe to run again. */
export async function sendQrPassEmails(recipients: QrPassRecipient[]): Promise<QrPassEmailResult> {
  const client = getSupabase();
  const valid = (recipients || []).filter((r) => r && r.id && r.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email));
  const skippedUpfront = (recipients || []).length - valid.length;

  if (!client) return { success: false, sent: 0, skipped: skippedUpfront, failed: valid.length, error: 'Not connected.' };
  if (!valid.length) return { success: true, sent: 0, skipped: skippedUpfront, failed: 0 };

  try {
    const { data, error } = await client.functions.invoke('send-qr-passes', {
      body: { recipients: valid },
    });
    if (error) {
      return { success: false, sent: 0, skipped: skippedUpfront, failed: valid.length, error: error.message };
    }
    return {
      success: true,
      sent: (data as any)?.sent || 0,
      skipped: ((data as any)?.skipped || 0) + skippedUpfront,
      failed: (data as any)?.failed || 0,
    };
  } catch (err: any) {
    return { success: false, sent: 0, skipped: skippedUpfront, failed: valid.length, error: err?.message || 'Failed to send.' };
  }
}

export async function setServiceStartTime(name: string, startTime: string, lateAfterMinutes = 15): Promise<boolean> {
  if (!name.trim()) return false;
  const token = getPortalToken();
  const res = await rawPortal({
    action: 'saveServiceTiming',
    name: name.trim(),
    startTime: startTime || null,
    lateAfterMinutes,
  }, token);
  if (res?.success) return true;
  const client = getSupabase();
  if (!client) return false;
  const { error } = await client.from('service_types')
    .update({ start_time: startTime || null, late_after_minutes: lateAfterMinutes } as any)
    .eq('name', name.trim());
  if (error) console.warn('setServiceStartTime error:', error.message);
  return !error;
}

export async function fetchBranchGoals(): Promise<Record<string, BranchGoal>> {
  try {
    const token = getPortalToken();
    if (!token) return {};
    const res = await rawPortal({ action: 'getBranchGoals' }, token);
    if (res?.success && res.goals && typeof res.goals === 'object') {
      return res.goals;
    }
    return {};
  } catch {
    return {};
  }
}

export async function saveBranchGoal(params: {
  churchName: string;
  monthlyAttendanceGoal: number;
  monthlyFirstTimerGoal: number;
}): Promise<{ success: boolean; goals?: Record<string, BranchGoal>; error?: string }> {
  try {
    const token = getPortalToken();
    const res = await rawPortal({
      action: 'saveBranchGoals',
      ...params,
    }, token);
    if (res?.success) return { success: true, goals: res.goals };
    return { success: false, error: res?.error?.message || res?.error || 'Could not save branch goal.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not save branch goal.' };
  }
}

export interface ChurchBillingHistoryResponse {
  success: boolean;
  churchName?: string;
  billing?: any;
  subscriptions?: Array<{
    id: string;
    period: string;
    periodLabel: string;
    amount: number;
    amountUsd: number;
    status: string;
    paidAt: string;
    reference: string;
  }>;
  transactions?: Array<{
    id: string;
    period: string;
    periodLabel: string;
    amount: number;
    amountUsd: number;
    method: string;
    phone: string;
    reference: string;
    status: string;
    isTest: boolean;
    createdAt: string;
  }>;
  error?: string;
}

export async function fetchChurchBillingHistory(): Promise<ChurchBillingHistoryResponse> {
  const token = getPortalToken();
  if (!token) return { success: false, error: 'Authentication required' };
  const res = await rawPortal({ action: 'getChurchBillingHistory' }, token);
  if (res?.success) return res;
  return { success: false, error: res?.error?.message || res?.error || 'Could not load billing history.' };
}

export async function mergeMembersInSupabase(
  primaryId: string,
  duplicateId: string,
): Promise<{
  success: boolean;
  movedAttendance?: number;
  dedupedAttendance?: number;
  serviceCount?: number;
  status?: string;
  error?: string;
}> {
  try {
    const token = getPortalToken();
    const res = await rawPortal({ action: 'mergeMembers', primaryId, duplicateId }, token);
    if (res?.success) return res;
    return { success: false, error: res?.error?.message || res?.error || 'Could not merge duplicate members.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not merge duplicate members.' };
  }
}

