import React, { useMemo, useState } from 'react';
import type { AttendanceRecord, Leader, Member } from '../types';
import {
  computeRetentionFunnel,
  computeWeeklyAttendanceTrends,
  findChurnRiskMembers,
} from '../utils/retentionUtils';
import { Button } from './Button';

interface RetentionAnalyticsPanelProps {
  members: Member[];
  attendanceRecords: AttendanceRecord[];
  leaders: Leader[];
  scopeLabel: string;
}

export const RetentionAnalyticsPanel: React.FC<RetentionAnalyticsPanelProps> = ({
  members,
  attendanceRecords,
  leaders,
  scopeLabel,
}) => {
  const [inactiveThreshold, setInactiveThreshold] = useState<number>(21);
  const [showAllAtRisk, setShowAllAtRisk] = useState(false);

  const funnel = useMemo(
    () => computeRetentionFunnel(members, attendanceRecords),
    [members, attendanceRecords]
  );

  const churnList = useMemo(
    () =>
      findChurnRiskMembers(members, attendanceRecords, leaders, {
        inactiveDays: inactiveThreshold,
      }),
    [members, attendanceRecords, leaders, inactiveThreshold]
  );

  const weeklyTrends = useMemo(
    () => computeWeeklyAttendanceTrends(attendanceRecords, { weeks: 8 }),
    [attendanceRecords]
  );

  const maxWeeklyTotal = Math.max(1, ...weeklyTrends.map(w => w.total));

  const funnelStages = [
    {
      label: 'Total Directory',
      count: funnel.totalMembers,
      pct: 100,
      color: 'bg-slate-900',
      sub: `${funnel.firstTimers} currently first-timers`,
    },
    {
      label: 'Converted Regulars (2+ Visits)',
      count: funnel.convertedRegulars,
      pct: funnel.conversionRatePct,
      color: 'bg-blue-700',
      sub: `${funnel.conversionRatePct}% of directory retained past first visit`,
    },
    {
      label: 'Active (Last 60 Days)',
      count: funnel.active60d,
      pct: funnel.activeRatePct,
      color: 'bg-indigo-600',
      sub: `${funnel.consistentRegulars} attended 3+ times in 60 days`,
    },
    {
      label: 'Foundation School Enrolled',
      count: funnel.foundationEnrolled,
      pct: funnel.totalMembers > 0 ? Math.round((funnel.foundationEnrolled / funnel.totalMembers) * 100) : 0,
      color: 'bg-emerald-600',
      sub: `${funnel.foundationGraduates} completed all 6 classes (${funnel.graduationRatePct}% graduation)`,
    },
  ];

  const visibleChurn = showAllAtRisk ? churnList : churnList.slice(0, 8);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-headline font-bold text-lg text-slate-900">
            Retention Funnel &amp; Care Watchlist
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            First-timer assimilation, 8-week punctuality momentum, and members overdue for check-in in {scopeLabel}.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-slate-500">Alert after:</span>
          {[14, 21, 30].map(days => (
            <button
              key={days}
              type="button"
              onClick={() => setInactiveThreshold(days)}
              className={`px-3 py-1.5 rounded-xl font-bold border transition-colors cursor-pointer ${
                inactiveThreshold === days
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {days}d
            </button>
          ))}
        </div>
      </div>

      {/* Top Row: Funnel + 8-Week Attendance & Punctuality Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Assimilation Funnel */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h4 className="font-headline font-bold text-sm text-slate-900">
                Assimilation &amp; Retention Funnel
              </h4>
              <p className="text-xs text-slate-500">From first check-in through Foundation School</p>
            </div>
            <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2.5 py-1 rounded-lg">
              {funnel.conversionRatePct}% Retained
            </span>
          </div>

          <div className="space-y-3.5">
            {funnelStages.map(stage => (
              <div key={stage.label} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">{stage.label}</span>
                  <span className="text-xs font-bold text-slate-900">
                    {stage.count}{' '}
                    <span className="text-slate-400 font-semibold">({stage.pct}%)</span>
                  </span>
                </div>
                <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${stage.color}`}
                    style={{ width: `${Math.min(100, Math.max(stage.count > 0 ? 4 : 0, stage.pct))}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500">{stage.sub}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 8-Week Attendance & Punctuality Trend */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h4 className="font-headline font-bold text-sm text-slate-900">
                8-Week Attendance &amp; Punctuality
              </h4>
              <p className="text-xs text-slate-500">On-time vs. late arrivals per week</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-semibold">
              <span className="flex items-center gap-1.5 text-slate-700">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" /> On-Time
              </span>
              <span className="flex items-center gap-1.5 text-slate-700">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" /> Late
              </span>
            </div>
          </div>

          <div className="grid grid-cols-8 gap-2 items-end h-44 pt-4">
            {weeklyTrends.map(week => {
              const totalHeightPct = Math.round((week.total / maxWeeklyTotal) * 100);
              const lateSharePct = week.total > 0 ? Math.round((week.late / week.total) * 100) : 0;
              return (
                <div key={week.weekStart} className="flex flex-col items-center gap-1.5 h-full justify-end">
                  <span className="text-[10px] font-bold text-slate-700">{week.total}</span>
                  <div className="w-full max-w-[34px] h-28 bg-slate-100 rounded-lg overflow-hidden flex flex-col justify-end">
                    {week.total > 0 && (
                      <div
                        className="w-full flex flex-col justify-end transition-all duration-300"
                        style={{ height: `${Math.max(8, totalHeightPct)}%` }}
                        title={`${week.label}: ${week.onTime} on-time, ${week.late} late (${week.lateRatePct}% late)`}
                      >
                        {week.late > 0 && (
                          <div
                            className="w-full bg-amber-500"
                            style={{ height: `${Math.max(12, lateSharePct)}%` }}
                          />
                        )}
                        <div className="w-full flex-1 bg-blue-700" />
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] font-semibold text-slate-500 text-center leading-tight">
                    {week.label}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 border-t border-slate-100 pt-3">
            <span>
              8-week total:{' '}
              <strong className="text-slate-900">
                {weeklyTrends.reduce((sum, w) => sum + w.total, 0)}
              </strong>{' '}
              check-ins
            </span>
            <span>
              Late arrivals:{' '}
              <strong className="text-amber-700">
                {weeklyTrends.reduce((sum, w) => sum + w.late, 0)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Churn-Risk / At-Risk Care Watchlist */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h4 className="font-headline font-bold text-sm text-slate-900">
              Churn-Risk Watchlist ({inactiveThreshold}+ Days Since Last Check-In)
            </h4>
            <p className="text-xs text-slate-500">
              Members who previously checked in but have not been seen for at least {inactiveThreshold} days.
            </p>
          </div>
          <span
            className={`text-xs font-bold px-3 py-1 rounded-lg border ${
              churnList.length > 0
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            {churnList.length} {churnList.length === 1 ? 'member' : 'members'} need follow-up
          </span>
        </div>

        {visibleChurn.length > 0 ? (
          <>
            <div className="divide-y divide-slate-100">
              {visibleChurn.map(item => {
                const riskBadge =
                  item.riskLevel === 'critical'
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : item.riskLevel === 'high'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200';
                return (
                  <div
                    key={item.member.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-sm text-slate-900 truncate">
                          {item.member.fullName}
                        </p>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${riskBadge}`}>
                          {item.daysSinceLastSeen}d away
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Last seen {item.lastSeenDate} • {item.totalVisits}{' '}
                        {item.totalVisits === 1 ? 'visit' : 'visits'} • Leader:{' '}
                        <span className="font-semibold text-slate-700">{item.assignedLeaderName}</span>
                        {item.member.church ? ` • ${item.member.church}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.whatsappUrl ? (
                        <a
                          href={item.whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                        >
                          <span className="material-symbols-outlined text-[15px]">chat</span>
                          WhatsApp Care
                        </a>
                      ) : (
                        <span className="text-xs text-slate-400 font-medium px-2">No phone</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {churnList.length > 8 && (
              <div className="pt-2 flex justify-center">
                <Button
                  variant="secondary"
                  className="text-xs px-3 py-1.5"
                  onClick={() => setShowAllAtRisk(prev => !prev)}
                >
                  {showAllAtRisk ? 'Show fewer' : `Show all ${churnList.length} members`}
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="py-8 text-center">
            <p className="text-sm font-bold text-emerald-700">
              All active members checked in within the last {inactiveThreshold} days.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Great pastoral follow-up — zero members currently flagged in this window.
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
