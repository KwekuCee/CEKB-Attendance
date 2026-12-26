import type { AttendanceRecord, Leader, Member } from '../types';
import { isFirstTimer } from './memberStatus';

export interface RetentionFunnelMetrics {
  totalMembers: number;
  firstTimers: number;
  convertedRegulars: number;
  active60d: number;
  consistentRegulars: number;
  foundationEnrolled: number;
  foundationGraduates: number;
  conversionRatePct: number;
  activeRatePct: number;
  foundationRatePct: number;
  graduationRatePct: number;
}

export type ChurnRiskLevel = 'watch' | 'high' | 'critical';

export interface ChurnRiskMember {
  member: Member;
  lastSeenDate: string;
  daysSinceLastSeen: number;
  totalVisits: number;
  riskLevel: ChurnRiskLevel;
  assignedLeaderName: string;
  whatsappUrl: string | null;
}

export interface WeeklyAttendanceTrend {
  weekStart: string;
  label: string;
  total: number;
  onTime: number;
  late: number;
  lateRatePct: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Normalize a local Ghana or international phone number to a wa.me deep link. */
export function formatGhanaWhatsAppUrl(phone?: string | null, message = ''): string | null {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 9) return null;
  let normalized = digits;
  if (digits.startsWith('0') && digits.length === 10) {
    normalized = `233${digits.slice(1)}`;
  } else if (digits.length === 9) {
    normalized = `233${digits}`;
  }
  const encoded = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${normalized}${encoded}`;
}

function parseIsoDayUtc(iso?: string | null): number | null {
  if (!iso) return null;
  const match = String(iso).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  return Number.isNaN(ms) ? null : ms;
}

function toIsoDayUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Compute First-Timer → Regular → Active → Foundation School funnel metrics.
 */
export function computeRetentionFunnel(
  members: Member[],
  attendanceRecords: AttendanceRecord[],
  referenceDate: Date = new Date()
): RetentionFunnelMetrics {
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const cutoff60Utc = refUtc - 60 * DAY_MS;

  const visits60dByMember = new Map<string, Set<string>>();
  for (const r of attendanceRecords) {
    if (!r?.memberId) continue;
    const dayMs = parseIsoDayUtc(r.date);
    if (dayMs === null || dayMs < cutoff60Utc || dayMs > refUtc) continue;
    const key = `${toIsoDayUtc(dayMs)}|${(r.serviceType || 'Sunday Service').trim().toLowerCase()}`;
    const set = visits60dByMember.get(r.memberId) || new Set<string>();
    set.add(key);
    visits60dByMember.set(r.memberId, set);
  }

  let firstTimers = 0;
  let convertedRegulars = 0;
  let active60d = 0;
  let consistentRegulars = 0;
  let foundationEnrolled = 0;
  let foundationGraduates = 0;

  for (const m of members) {
    if (!m) continue;
    if (isFirstTimer(m, attendanceRecords)) {
      firstTimers += 1;
    } else {
      convertedRegulars += 1;
    }

    const recentVisits = visits60dByMember.get(m.id)?.size || 0;
    if (recentVisits >= 1) active60d += 1;
    if (recentVisits >= 3) consistentRegulars += 1;

    const fc = Number(m.foundationClass || 0);
    if (fc >= 1) foundationEnrolled += 1;
    if (fc >= 6) foundationGraduates += 1;
  }

  const totalMembers = members.length;
  const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);

  return {
    totalMembers,
    firstTimers,
    convertedRegulars,
    active60d,
    consistentRegulars,
    foundationEnrolled,
    foundationGraduates,
    conversionRatePct: pct(convertedRegulars, totalMembers),
    activeRatePct: pct(active60d, totalMembers),
    foundationRatePct: pct(foundationEnrolled, Math.max(convertedRegulars, 1)),
    graduationRatePct: pct(foundationGraduates, foundationEnrolled),
  };
}

/**
 * Identify previously active members who have not checked in for `inactiveDays` (default 21) or more.
 */
export function findChurnRiskMembers(
  members: Member[],
  attendanceRecords: AttendanceRecord[],
  leaders: Leader[] = [],
  options: { inactiveDays?: number; referenceDate?: Date } = {}
): ChurnRiskMember[] {
  const inactiveDays = options.inactiveDays ?? 21;
  const ref = options.referenceDate ?? new Date();
  const refUtc = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());

  const leaderById = new Map<string, Leader>();
  for (const l of leaders) {
    if (l?.id) leaderById.set(l.id, l);
  }

  const attendanceByMember = new Map<string, { lastDayMs: number; keys: Set<string> }>();
  for (const r of attendanceRecords) {
    if (!r?.memberId) continue;
    const dayMs = parseIsoDayUtc(r.date);
    if (dayMs === null || dayMs > refUtc) continue;
    const entry = attendanceByMember.get(r.memberId) || { lastDayMs: dayMs, keys: new Set<string>() };
    if (dayMs > entry.lastDayMs) entry.lastDayMs = dayMs;
    entry.keys.add(`${toIsoDayUtc(dayMs)}|${(r.serviceType || 'Sunday Service').trim().toLowerCase()}`);
    attendanceByMember.set(r.memberId, entry);
  }

  const results: ChurnRiskMember[] = [];
  for (const m of members) {
    if (!m) continue;
    const att = attendanceByMember.get(m.id);
    if (!att) continue;
    const totalVisits = Math.max(att.keys.size, Number(m.serviceCount || 0));
    if (totalVisits < 1) continue;

    const daysSinceLastSeen = Math.floor((refUtc - att.lastDayMs) / DAY_MS);
    if (daysSinceLastSeen < inactiveDays) continue;

    const riskLevel: ChurnRiskLevel =
      daysSinceLastSeen >= 42 ? 'critical' : daysSinceLastSeen >= 28 ? 'high' : 'watch';

    const assignedLeader =
      (m.invitedByLeaderId ? leaderById.get(m.invitedByLeaderId)?.fullName : '') ||
      m.invitedBy ||
      'Unassigned';

    const greeting = `Hello ${m.fullName}, we missed you at ${m.church || 'church'}! Checking in to see how you are doing and praying with you this week. Hope to see you this Sunday!`;
    results.push({
      member: m,
      lastSeenDate: toIsoDayUtc(att.lastDayMs),
      daysSinceLastSeen,
      totalVisits,
      riskLevel,
      assignedLeaderName: assignedLeader,
      whatsappUrl: formatGhanaWhatsAppUrl(m.phone, greeting),
    });
  }

  results.sort((a, b) => {
    if (b.daysSinceLastSeen !== a.daysSinceLastSeen) {
      return b.daysSinceLastSeen - a.daysSinceLastSeen;
    }
    return b.totalVisits - a.totalVisits;
  });

  return results;
}

/**
 * Compute an N-week (Monday-anchored) attendance and punctuality trend.
 */
export function computeWeeklyAttendanceTrends(
  attendanceRecords: AttendanceRecord[],
  options: { weeks?: number; referenceDate?: Date } = {}
): WeeklyAttendanceTrend[] {
  const weeks = Math.max(1, options.weeks ?? 8);
  const ref = options.referenceDate ?? new Date();
  const refUtc = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());

  // Anchor to Monday of the reference week (UTC day: 0=Sun..6=Sat -> Mon offset)
  const dayOfWeek = new Date(refUtc).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const currentWeekMonday = refUtc - daysSinceMonday * DAY_MS;

  const buckets = new Map<string, { total: number; late: number; startMs: number }>();
  const orderedKeys: string[] = [];

  for (let i = weeks - 1; i >= 0; i--) {
    const startMs = currentWeekMonday - i * 7 * DAY_MS;
    const key = toIsoDayUtc(startMs);
    orderedKeys.push(key);
    buckets.set(key, { total: 0, late: 0, startMs });
  }

  const earliestMs = currentWeekMonday - (weeks - 1) * 7 * DAY_MS;
  const latestMs = currentWeekMonday + 7 * DAY_MS - 1;

  for (const r of attendanceRecords) {
    const dayMs = parseIsoDayUtc(r?.date);
    if (dayMs === null || dayMs < earliestMs || dayMs > latestMs) continue;
    const offsetWeeks = Math.floor((dayMs - earliestMs) / (7 * DAY_MS));
    const key = orderedKeys[offsetWeeks];
    if (!key) continue;
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.total += 1;
    if (r.isLate) bucket.late += 1;
  }

  return orderedKeys.map(key => {
    const b = buckets.get(key)!;
    const onTime = Math.max(0, b.total - b.late);
    const label = new Date(b.startMs).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    return {
      weekStart: key,
      label,
      total: b.total,
      onTime,
      late: b.late,
      lateRatePct: b.total > 0 ? Math.round((b.late / b.total) * 100) : 0,
    };
  });
}
