import type { AttendanceRecord, ChurchBranch, Leader, Member } from '../types';
import type { LeaderAttendanceNode } from './analyticsUtils';
import { isFirstTimer } from './memberStatus';

export interface BranchGoal {
  churchName: string;
  monthlyAttendanceGoal: number;
  monthlyFirstTimerGoal: number;
  updatedBy?: string;
  updatedAt?: string;
}

export interface BranchComparisonRow {
  churchName: string;
  zone: string;
  pastor: string;
  totalMembers: number;
  activeLeaders: number;
  mtdAttendance: number;
  attendanceGoal: number;
  attendanceGoalPct: number;
  mtdFirstTimers: number;
  firstTimerGoal: number;
  firstTimerGoalPct: number;
  lateCount: number;
  lateRatePct: number;
}

export function getCurrentMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function computeBranchComparison(params: {
  churches: ChurchBranch[];
  members: Member[];
  leaders: Leader[];
  attendanceRecords: AttendanceRecord[];
  goals: Record<string, BranchGoal>;
  monthKey?: string;
}): BranchComparisonRow[] {
  const { churches, members, leaders, attendanceRecords, goals } = params;
  const monthKey = params.monthKey || getCurrentMonthKey();

  const branchNames = new Map<string, { name: string; zone: string; pastor: string }>();
  churches.forEach((c) => {
    if (!c?.name) return;
    branchNames.set(c.name.toLowerCase(), {
      name: c.name,
      zone: c.zone || 'Zone 1',
      pastor: c.pastor || 'Unassigned',
    });
  });

  members.forEach((m) => {
    const n = m?.church?.trim();
    if (n && !branchNames.has(n.toLowerCase())) {
      branchNames.set(n.toLowerCase(), { name: n, zone: 'General', pastor: 'Unassigned' });
    }
  });

  const rows: BranchComparisonRow[] = [];

  for (const [key, info] of branchNames.entries()) {
    const branchMembers = members.filter((m) => (m?.church || '').toLowerCase() === key);
    const branchLeaders = leaders.filter((l) => (l?.church || '').toLowerCase() === key);
    const monthAttendance = attendanceRecords.filter(
      (a) =>
        (a?.church || '').toLowerCase() === key &&
        String(a.date || '').slice(0, 7) === monthKey,
    );

    const mtdAttendance = monthAttendance.length;
    const lateCount = monthAttendance.filter((a) => Boolean(a.isLate)).length;
    const lateRatePct = mtdAttendance > 0 ? Math.round((lateCount / mtdAttendance) * 100) : 0;

    const mtdFirstTimerIds = new Set<string>();
    monthAttendance.forEach((a) => {
      if (a.memberRole === 'First Timer') mtdFirstTimerIds.add(a.memberId);
    });
    branchMembers.forEach((m) => {
      if (
        String(m.joinDate || '').slice(0, 7) === monthKey &&
        isFirstTimer(m, attendanceRecords)
      ) {
        mtdFirstTimerIds.add(m.id);
      }
    });
    const mtdFirstTimers = mtdFirstTimerIds.size;

    const goalEntry =
      goals[info.name] ||
      Object.values(goals).find((g) => (g.churchName || '').toLowerCase() === key);
    const attendanceGoal = Math.max(0, Number(goalEntry?.monthlyAttendanceGoal ?? 100));
    const firstTimerGoal = Math.max(0, Number(goalEntry?.monthlyFirstTimerGoal ?? 15));

    const attendanceGoalPct =
      attendanceGoal > 0 ? Math.min(999, Math.round((mtdAttendance / attendanceGoal) * 100)) : 0;
    const firstTimerGoalPct =
      firstTimerGoal > 0 ? Math.min(999, Math.round((mtdFirstTimers / firstTimerGoal) * 100)) : 0;

    rows.push({
      churchName: info.name,
      zone: info.zone,
      pastor: info.pastor,
      totalMembers: branchMembers.length,
      activeLeaders: branchLeaders.length,
      mtdAttendance,
      attendanceGoal,
      attendanceGoalPct,
      mtdFirstTimers,
      firstTimerGoal,
      firstTimerGoalPct,
      lateCount,
      lateRatePct,
    });
  }

  return rows.sort((a, b) => b.mtdAttendance - a.mtdAttendance || b.totalMembers - a.totalMembers);
}

/**
 * Collects a leader node and all downstream leader IDs/names recursively.
 */
export function collectSubtreeLeaderKeys(node?: LeaderAttendanceNode): {
  ids: Set<string>;
  names: Set<string>;
} {
  const ids = new Set<string>();
  const names = new Set<string>();
  const walk = (n?: LeaderAttendanceNode) => {
    if (!n) return;
    ids.add(n.id);
    if (n.name) names.add(n.name.toLowerCase());
    (n.children || []).forEach(walk);
  };
  walk(node);
  return { ids, names };
}
