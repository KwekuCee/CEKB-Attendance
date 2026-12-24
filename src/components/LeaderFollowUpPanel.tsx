import React, { useEffect, useMemo, useState } from 'react';
import type { AttendanceRecord, Leader, Member } from '../types';
import {
  fetchAbsenceRecords,
  saveAbsenceFollowUp,
  type AbsenceRecord,
} from '../lib/supabaseService';
import {
  computeFirstTimerJourney,
  FOLLOW_UP_STATUSES,
  type FollowUpStatus,
} from '../utils/followUpUtils';
import { isFirstTimer } from '../utils/memberStatus';
import { Button } from './Button';

interface LeaderFollowUpPanelProps {
  churchName: string;
  recordedBy: string;
  leader?: Leader;
  members: Member[];
  leaders: Leader[];
  attendance: AttendanceRecord[];
  serviceTypes?: string[];
}

const REASONS = [
  'No response yet',
  'Travelled',
  'Unwell / Hospital',
  'Work / School commitment',
  'Family commitment',
  'Promised to attend next service',
  'Relocated',
  'Other',
];

const STATUS_STYLE: Record<FollowUpStatus, string> = {
  Pending: 'bg-slate-100 text-slate-700 border-slate-200',
  Called: 'bg-blue-50 text-blue-700 border-blue-200',
  'WhatsApp Sent': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Visited: 'bg-purple-50 text-purple-700 border-purple-200',
  Resolved: 'bg-teal-50 text-teal-800 border-teal-200',
};

const STAGE_STYLE: Record<string, string> = {
  'Visit 1': 'bg-amber-50 text-amber-800 border-amber-200',
  'Visit 2': 'bg-blue-50 text-blue-800 border-blue-200',
  'Foundation School': 'bg-indigo-50 text-indigo-800 border-indigo-200',
  'Cell Placed': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Established: 'bg-teal-50 text-teal-800 border-teal-200',
};

const waLink = (phone: string, text: string) => {
  const digits = (phone || '').replace(/\D/g, '');
  const intl = digits.startsWith('0') ? '233' + digits.slice(1) : digits;
  return intl ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : '';
};

export const LeaderFollowUpPanel: React.FC<LeaderFollowUpPanelProps> = ({
  churchName,
  recordedBy,
  leader,
  members,
  leaders,
  attendance,
  serviceTypes = ['Sunday Service', 'Midweek Service', 'Special Service'],
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const [subTab, setSubTab] = useState<'absentees' | 'first_timers'>('absentees');
  const [serviceDate, setServiceDate] = useState(() => {
    const latest = attendance
      .map((a) => a.date || '')
      .filter(Boolean)
      .sort()
      .reverse()[0];
    return latest || today;
  });
  const [serviceType, setServiceType] = useState(serviceTypes[0] || 'Sunday Service');
  const [statusFilter, setStatusFilter] = useState<'All' | FollowUpStatus>('All');
  const [search, setSearch] = useState('');
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>('');
  const [drafts, setDrafts] = useState<
    Record<string, { status: FollowUpStatus; reason: string; note: string }>
  >({});

  useEffect(() => {
    fetchAbsenceRecords().then(setAbsences).catch(() => {});
  }, []);

  const presentIds = useMemo(() => {
    const set = new Set<string>();
    attendance.forEach((a) => {
      if (a.date === serviceDate && a.serviceType === serviceType) {
        set.add(a.memberId);
      }
    });
    return set;
  }, [attendance, serviceDate, serviceType]);

  const savedFor = (memberId: string, svcType = serviceType, svcDate = serviceDate) =>
    absences.find(
      (a) =>
        a.memberId === memberId &&
        a.serviceType === svcType &&
        a.serviceDate === svcDate,
    );

  const absentMembers = useMemo(
    () => members.filter((m) => !presentIds.has(m.id)),
    [members, presentIds],
  );

  const visibleAbsent = useMemo(() => {
    const q = search.trim().toLowerCase();
    return absentMembers.filter((m) => {
      const saved = savedFor(m.id);
      const currentStatus: FollowUpStatus =
        drafts[m.id]?.status || saved?.followUpStatus || 'Pending';
      if (statusFilter !== 'All' && currentStatus !== statusFilter) return false;
      if (
        q &&
        !m.fullName.toLowerCase().includes(q) &&
        !(m.phone || '').toLowerCase().includes(q) &&
        !(m.invitedBy || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [absentMembers, absences, drafts, statusFilter, search, serviceDate, serviceType]);

  const statusCounts = useMemo(() => {
    const counts: Record<FollowUpStatus, number> = {
      Pending: 0,
      Called: 0,
      'WhatsApp Sent': 0,
      Visited: 0,
      Resolved: 0,
    };
    absentMembers.forEach((m) => {
      const saved = savedFor(m.id);
      const st: FollowUpStatus = saved?.followUpStatus || 'Pending';
      counts[st] = (counts[st] || 0) + 1;
    });
    return counts;
  }, [absentMembers, absences, serviceDate, serviceType]);

  const firstTimerRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members
      .map((m) => ({
        member: m,
        journey: computeFirstTimerJourney(m, attendance),
        currentlyFirstTimer: isFirstTimer(m, attendance),
      }))
      .filter((row) => row.currentlyFirstTimer || row.journey.stepIndex <= 4)
      .filter((row) => {
        if (!q) return true;
        return (
          row.member.fullName.toLowerCase().includes(q) ||
          (row.member.phone || '').toLowerCase().includes(q) ||
          row.journey.stage.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.journey.stepIndex - b.journey.stepIndex);
  }, [members, attendance, search]);

  const leaderFor = (m: Member) =>
    leaders.find(
      (l) =>
        (m.invitedByLeaderId && l.id === m.invitedByLeaderId) ||
        (m.invitedBy && l.fullName.toLowerCase() === m.invitedBy.toLowerCase()),
    );

  const handleSaveFollowUp = async (
    member: Member,
    override?: { status?: FollowUpStatus; reason?: string; note?: string; svcType?: string; svcDate?: string },
  ) => {
    const svcType = override?.svcType || serviceType;
    const svcDate = override?.svcDate || serviceDate;
    const saved = savedFor(member.id, svcType, svcDate);
    const current = drafts[member.id] || {
      status: saved?.followUpStatus || 'Pending',
      reason: saved?.reason || 'No response yet',
      note: saved?.note || '',
    };
    const nextStatus = override?.status || current.status;
    const nextReason = override?.reason || current.reason || 'Follow-up Logged';
    const nextNote = override?.note !== undefined ? override.note : current.note;
    const assigned = leaderFor(member) || leader;

    setSavingId(member.id);
    const ok = await saveAbsenceFollowUp({
      memberId: member.id,
      memberName: member.fullName,
      church: member.church || churchName,
      serviceType: svcType,
      serviceDate: svcDate,
      reason: nextReason,
      note: nextNote,
      followUpStatus: nextStatus,
      assignedLeaderId: assigned?.id,
      assignedLeaderName: assigned?.fullName,
      recordedBy,
    });
    setSavingId(null);

    if (ok) {
      setFeedback(`Saved ${nextStatus} follow-up for ${member.fullName}.`);
      setTimeout(() => setFeedback(''), 3500);
      const refreshed = await fetchAbsenceRecords();
      setAbsences(refreshed);
    } else {
      setFeedback(`Could not save follow-up for ${member.fullName}. Please try again.`);
      setTimeout(() => setFeedback(''), 4000);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-2xl font-extrabold text-slate-900 tracking-tight">
            Follow-Up & First-Timer Journey
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Track absentees in your {leader?.leaderType || 'Cell'} flock, log call & visit status, and guide first timers into fellowship.
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 self-start">
          <button
            type="button"
            onClick={() => setSubTab('absentees')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'absentees'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="material-symbols-outlined text-[16px]">phone_in_talk</span>
            Absentee Follow-Up ({absentMembers.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('first_timers')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'first_timers'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="material-symbols-outlined text-[16px]">route</span>
            First-Timer Journey ({firstTimerRows.length})
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-bold text-emerald-800 flex items-center gap-2">
          <span className="material-symbols-outlined text-[16px]">check_circle</span>
          <span>{feedback}</span>
        </div>
      )}

      {subTab === 'absentees' ? (
        <div className="space-y-4">
          {/* Status Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {FOLLOW_UP_STATUSES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(statusFilter === st ? 'All' : st)}
                className={`rounded-2xl p-3.5 border text-left transition-all cursor-pointer ${
                  statusFilter === st
                    ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/20'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{st}</p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {statusCounts[st]}
                </p>
              </button>
            ))}
          </div>

          {/* Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 shadow-xs">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Service Date
              </label>
              <input
                type="date"
                value={serviceDate}
                onChange={(e) => setServiceDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Service Program
              </label>
              <select
                value={serviceType}
                onChange={(e) => setServiceType(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-600"
              >
                {Array.from(new Set(serviceTypes)).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Follow-Up Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'All' | FollowUpStatus)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-600"
              >
                <option value="All">All Statuses</option>
                {FOLLOW_UP_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Search Member
              </label>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name or phone..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {/* Absentee Cards */}
          <div className="space-y-3">
            {visibleAbsent.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
                <span className="material-symbols-outlined text-4xl text-emerald-500 block mb-2">
                  celebration
                </span>
                Everyone in this view was present or matches no pending follow-ups.
              </div>
            ) : (
              visibleAbsent.map((m) => {
                const saved = savedFor(m.id);
                const draft = drafts[m.id] || {
                  status: saved?.followUpStatus || 'Pending',
                  reason: saved?.reason || 'No response yet',
                  note: saved?.note || '',
                };
                const memberWa = waLink(
                  m.phone,
                  `Hello ${m.fullName.split(' ')[0]}, we missed you at ${serviceType} (${serviceDate}) at ${churchName}. Hope all is well with you — praying for you and looking forward to seeing you this week!`,
                );
                const updateDraft = (patch: Partial<typeof draft>) =>
                  setDrafts((prev) => ({
                    ...prev,
                    [m.id]: { ...draft, ...patch },
                  }));

                return (
                  <div
                    key={m.id}
                    className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-sm text-slate-900">{m.fullName}</h4>
                          <span
                            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${STATUS_STYLE[draft.status]}`}
                          >
                            {draft.status}
                          </span>
                          {isFirstTimer(m, attendance) && (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                              First Timer
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {m.phone || 'No phone on file'} · Assigned to:{' '}
                          <strong className="text-slate-700">{m.invitedBy || leader?.fullName || 'Cell'}</strong>
                          {saved?.recordedBy ? ` · Last updated by ${saved.recordedBy}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {m.phone && (
                          <a
                            href={`tel:${m.phone}`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold"
                          >
                            <span className="material-symbols-outlined text-[15px]">call</span>
                            Call
                          </a>
                        )}
                        {memberWa && (
                          <a
                            href={memberWa}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => updateDraft({ status: 'WhatsApp Sent' })}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                          >
                            <span className="material-symbols-outlined text-[15px]">chat</span>
                            WhatsApp
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center pt-2 border-t border-slate-100">
                      <div className="md:col-span-3">
                        <select
                          aria-label={`Follow-up status for ${m.fullName}`}
                          value={draft.status}
                          onChange={(e) =>
                            updateDraft({ status: e.target.value as FollowUpStatus })
                          }
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-600"
                        >
                          {FOLLOW_UP_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              Status: {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-3">
                        <select
                          aria-label={`Absence reason for ${m.fullName}`}
                          value={draft.reason}
                          onChange={(e) => updateDraft({ reason: e.target.value })}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-600"
                        >
                          {REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-4">
                        <input
                          type="text"
                          value={draft.note}
                          onChange={(e) => updateDraft({ note: e.target.value })}
                          placeholder="Call summary, prayer request, visit note..."
                          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>
                      <div className="md:col-span-2 flex justify-end">
                        <Button
                          variant="primary"
                          disabled={savingId === m.id}
                          onClick={() => handleSaveFollowUp(m)}
                          className="w-full text-xs py-2"
                        >
                          {savingId === m.id ? 'Saving...' : 'Save'}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* First-Timer Retention Journey */
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {(['Visit 1', 'Visit 2', 'Foundation School', 'Cell Placed', 'Established'] as const).map(
              (stage) => {
                const count = firstTimerRows.filter((r) => r.journey.stage === stage).length;
                return (
                  <div
                    key={stage}
                    className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs"
                  >
                    <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      {stage}
                    </p>
                    <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                      {count}
                    </p>
                  </div>
                );
              },
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter first timers by name, phone, or stage..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-600"
            />
          </div>

          <div className="space-y-3">
            {firstTimerRows.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
                No first timers currently in your follow-up journey.
              </div>
            ) : (
              firstTimerRows.map(({ member: m, journey }) => {
                const welcomeWa = waLink(
                  m.phone,
                  `Hello ${m.fullName.split(' ')[0]}! Thank you for worshipping with us at ${churchName}. We'd love to stay connected and help you settle into our cell family.`,
                );
                return (
                  <div
                    key={m.id}
                    className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-sm text-slate-900">{m.fullName}</h4>
                          <span
                            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                              STAGE_STYLE[journey.stage] || 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            Step {journey.stepIndex}/5 · {journey.stage}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {m.phone || 'No phone'} · Visits: <strong>{journey.visits}</strong> · Foundation School:{' '}
                          <strong>Class {journey.foundationClass}/7</strong> · Joined {m.joinDate || 'Recently'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {welcomeWa && (
                          <a
                            href={welcomeWa}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                          >
                            <span className="material-symbols-outlined text-[15px]">chat</span>
                            Message
                          </a>
                        )}
                        <Button
                          variant="secondary"
                          disabled={savingId === m.id}
                          onClick={() =>
                            handleSaveFollowUp(m, {
                              status: 'Called',
                              reason: `First-Timer Follow-Up (${journey.stage})`,
                              note: journey.nextAction,
                              svcType: 'First-Timer Follow-Up',
                              svcDate: today,
                            })
                          }
                          className="text-xs py-1.5 px-3"
                        >
                          Log Call
                        </Button>
                      </div>
                    </div>

                    {/* 5-step visual journey bar */}
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-5 gap-1.5">
                        {[
                          'Visit 1',
                          'Visit 2',
                          'Foundation',
                          'Cell Placed',
                          'Established',
                        ].map((label, idx) => {
                          const completed = idx + 1 <= journey.stepIndex;
                          return (
                            <div key={label} className="space-y-1">
                              <div
                                className={`h-2 rounded-full ${
                                  completed ? 'bg-blue-600' : 'bg-slate-200'
                                }`}
                              />
                              <p
                                className={`text-[10px] font-bold truncate ${
                                  completed ? 'text-blue-700' : 'text-slate-400'
                                }`}
                              >
                                {label}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-3 py-2 flex items-center gap-2">
                        <span className="material-symbols-outlined text-[16px] text-blue-600">
                          arrow_forward
                        </span>
                        <span>
                          <strong>Next step:</strong> {journey.nextAction}
                        </span>
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
