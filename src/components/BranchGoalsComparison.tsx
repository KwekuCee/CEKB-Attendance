import React, { useEffect, useMemo, useState } from 'react';
import type { AttendanceRecord, AuthSessionUser, ChurchBranch, Leader, Member } from '../types';
import { fetchBranchGoals, saveBranchGoal } from '../lib/supabaseService';
import {
  computeBranchComparison,
  getCurrentMonthKey,
  type BranchGoal,
} from '../utils/goalsAndTree';
import { Button } from './Button';

interface BranchGoalsComparisonProps {
  userRole?: AuthSessionUser['role'];
  userChurch?: string;
  churches: ChurchBranch[];
  members: Member[];
  leaders: Leader[];
  attendanceRecords: AttendanceRecord[];
}

export const BranchGoalsComparison: React.FC<BranchGoalsComparisonProps> = ({
  userRole,
  userChurch = '',
  churches,
  members,
  leaders,
  attendanceRecords,
}) => {
  const isSuperadmin = userRole === 'Superadmin';
  const isChurchPastor = userRole === 'Church Pastor';
  const [goals, setGoals] = useState<Record<string, BranchGoal>>({});
  const [editingBranch, setEditingBranch] = useState<string | null>(null);
  const [attGoalInput, setAttGoalInput] = useState('100');
  const [ftGoalInput, setFtGoalInput] = useState('15');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const monthKey = getCurrentMonthKey();

  useEffect(() => {
    fetchBranchGoals().then(setGoals).catch(() => {});
  }, []);

  const scopedChurches = useMemo(() => {
    if (isSuperadmin) return churches;
    const target = userChurch.toLowerCase();
    const matched = churches.filter((c) => (c.name || '').toLowerCase() === target);
    if (matched.length > 0) return matched;
    if (userChurch) {
      return [
        {
          id: 'own',
          name: userChurch,
          pastor: '',
          membersCount: members.length,
          status: 'Active' as const,
          zone: 'Branch',
          pcfCount: 0,
          cellCount: 0,
          bsctCount: 0,
        },
      ];
    }
    return [];
  }, [churches, isSuperadmin, userChurch, members.length]);

  const rows = useMemo(
    () =>
      computeBranchComparison({
        churches: scopedChurches,
        members: isSuperadmin
          ? members
          : members.filter((m) => (m.church || '').toLowerCase() === userChurch.toLowerCase()),
        leaders: isSuperadmin
          ? leaders
          : leaders.filter((l) => (l.church || '').toLowerCase() === userChurch.toLowerCase()),
        attendanceRecords: isSuperadmin
          ? attendanceRecords
          : attendanceRecords.filter(
              (a) => (a.church || '').toLowerCase() === userChurch.toLowerCase(),
            ),
        goals,
        monthKey,
      }),
    [scopedChurches, isSuperadmin, userChurch, members, leaders, attendanceRecords, goals, monthKey],
  );

  const canEditBranch = (churchName: string) =>
    isSuperadmin || (isChurchPastor && churchName.toLowerCase() === userChurch.toLowerCase());

  const openEditor = (churchName: string, currentAtt: number, currentFt: number) => {
    setEditingBranch(churchName);
    setAttGoalInput(String(currentAtt));
    setFtGoalInput(String(currentFt));
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch) return;
    setSaving(true);
    const res = await saveBranchGoal({
      churchName: editingBranch,
      monthlyAttendanceGoal: Math.max(0, Number(attGoalInput) || 0),
      monthlyFirstTimerGoal: Math.max(0, Number(ftGoalInput) || 0),
    });
    setSaving(false);
    if (res.success) {
      if (res.goals) setGoals((prev) => ({ ...prev, ...res.goals }));
      setNotice(`Monthly goals updated for ${editingBranch}.`);
      setTimeout(() => setNotice(''), 3500);
      setEditingBranch(null);
    } else {
      setNotice(res.error || 'Could not update goals.');
      setTimeout(() => setNotice(''), 4000);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h3 className="font-headline font-bold text-base text-slate-900">
            {isSuperadmin ? 'Branch Comparison & Monthly Goals' : 'Monthly Branch Goals & Performance'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Month-to-date ({monthKey}) attendance, first-timer targets, and punctuality across{' '}
            {isSuperadmin ? 'every branch' : userChurch || 'your branch'}.
          </p>
        </div>
        <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
          {isSuperadmin || isChurchPastor ? 'Pastor Goals Editable' : 'Read-Only Targets'}
        </span>
      </div>

      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs font-bold text-emerald-800">
          {notice}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="text-sm text-slate-500 py-6 text-center">No branch performance data yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[740px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="py-3 px-3">Branch</th>
                <th className="py-3 px-3">Attendance vs Goal</th>
                <th className="py-3 px-3">First Timers vs Goal</th>
                <th className="py-3 px-3">Late Rate</th>
                <th className="py-3 px-3">Leaders / Members</th>
                <th className="py-3 px-3 text-right">Targets</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {rows.map((row) => (
                <tr key={row.churchName} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-3">
                    <p className="font-bold text-slate-900">{row.churchName}</p>
                    <p className="text-[11px] text-slate-500">{row.zone}</p>
                  </td>
                  <td className="py-3.5 px-3 min-w-[180px]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-slate-800 tabular-nums">
                        {row.mtdAttendance} / {row.attendanceGoal}
                      </span>
                      <span
                        className={`text-[11px] font-extrabold tabular-nums ${
                          row.attendanceGoalPct >= 100
                            ? 'text-emerald-600'
                            : row.attendanceGoalPct >= 60
                              ? 'text-blue-600'
                              : 'text-amber-600'
                        }`}
                      >
                        {row.attendanceGoalPct}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          row.attendanceGoalPct >= 100
                            ? 'bg-emerald-500'
                            : row.attendanceGoalPct >= 60
                              ? 'bg-blue-600'
                              : 'bg-amber-500'
                        }`}
                        style={{ width: `${Math.min(100, row.attendanceGoalPct)}%` }}
                      />
                    </div>
                  </td>
                  <td className="py-3.5 px-3 min-w-[160px]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-slate-800 tabular-nums">
                        {row.mtdFirstTimers} / {row.firstTimerGoal}
                      </span>
                      <span className="text-[11px] font-extrabold text-indigo-700 tabular-nums">
                        {row.firstTimerGoalPct}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-600"
                        style={{ width: `${Math.min(100, row.firstTimerGoalPct)}%` }}
                      />
                    </div>
                  </td>
                  <td className="py-3.5 px-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold text-[11px] ${
                        row.lateRatePct >= 25
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      {row.lateCount} late ({row.lateRatePct}%)
                    </span>
                  </td>
                  <td className="py-3.5 px-3 text-slate-700 font-semibold tabular-nums">
                    {row.activeLeaders} leaders · {row.totalMembers} members
                  </td>
                  <td className="py-3.5 px-3 text-right">
                    {canEditBranch(row.churchName) ? (
                      <Button
                        variant="secondary"
                        onClick={() =>
                          openEditor(row.churchName, row.attendanceGoal, row.firstTimerGoal)
                        }
                        className="text-xs py-1 px-2.5"
                      >
                        Set Goal
                      </Button>
                    ) : (
                      <span className="text-[11px] text-slate-400">Pastor only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Goal Editor Modal */}
      {editingBranch && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingBranch(null)}
        >
          <form
            onSubmit={handleSaveGoal}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4"
          >
            <div>
              <h4 className="font-headline font-bold text-lg text-slate-900">
                Set Monthly Goals — {editingBranch}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure monthly attendance and first-timer targets tracked on dashboards.
              </p>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700">Monthly Attendance Goal</span>
              <input
                type="number"
                min="0"
                required
                value={attGoalInput}
                onChange={(e) => setAttGoalInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-bold text-slate-900 outline-none focus:border-blue-600"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700">Monthly First-Timer Goal</span>
              <input
                type="number"
                min="0"
                required
                value={ftGoalInput}
                onChange={(e) => setFtGoalInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-bold text-slate-900 outline-none focus:border-blue-600"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setEditingBranch(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Goals'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
