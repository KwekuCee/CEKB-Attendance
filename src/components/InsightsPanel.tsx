import React, { useEffect, useMemo, useState } from 'react';
import { getSupabase } from '../lib/supabase';
import { mergeMembersInSupabase } from '../lib/supabaseService';
import { AttendanceRecord, Leader, Member } from '../types';
import { isFirstTimer } from '../utils/memberStatus';
import { useToast } from '../context/ToastContext';
import { Button } from './Button';
import { ActionDialog } from './ActionDialog';

interface Props {
  members: Member[];
  leaders: Leader[];
  attendanceRecords: AttendanceRecord[];
  isGroupView: boolean;
  onMembersMerged?: (primaryId: string, duplicateId: string) => void;
}

const norm = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const phoneKey = (p?: string) => {
  const d = (p || '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : '';
};
const TYPE_ORDER = ['Church Coordinator', 'PCF Leader', 'Cell Leader', 'BSCT'];

/** Branch comparison, leader structure and one-click duplicate member merge. */
export const InsightsPanel: React.FC<Props> = ({
  members,
  leaders,
  attendanceRecords,
  isGroupView,
  onMembersMerged,
}) => {
  const toast = useToast();
  const [tab, setTab] = useState<'compare' | 'structure' | 'duplicates' | 'goals' | 'health'>(
    isGroupView ? 'compare' : 'structure',
  );
  const [primaryByGroup, setPrimaryByGroup] = useState<Record<string, string>>({});
  const [mergeTarget, setMergeTarget] = useState<{ primary: Member; duplicate: Member } | null>(null);
  const [merging, setMerging] = useState(false);

  const comparison = useMemo(() => {
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const map = new Map<string, { members: number; checkins: number; firstTimers: number; leaders: number }>();
    const get = (c: string) => {
      const k = c || 'Unassigned';
      if (!map.has(k)) map.set(k, { members: 0, checkins: 0, firstTimers: 0, leaders: 0 });
      return map.get(k)!;
    };
    members.forEach((m) => {
      const v = get(m.church);
      v.members++;
      if (isFirstTimer(m, attendanceRecords)) v.firstTimers++;
    });
    leaders.forEach((l) => get(l.church).leaders++);
    attendanceRecords.forEach((r) => {
      if ((r.date || '') >= since) get(r.church).checkins++;
    });
    return Array.from(map.entries()).sort((a, b) => b[1].checkins - a[1].checkins);
  }, [members, leaders, attendanceRecords]);
  const maxCheck = Math.max(1, ...comparison.map(([, v]) => v.checkins));

  const duplicates = useMemo(() => {
    const groups = new Map<string, Member[]>();
    members.forEach((m) => {
      const keys = [`n:${norm(m.fullName)}|${norm(m.church)}`];
      const pk = phoneKey(m.phone);
      if (pk) keys.push(`p:${pk}|${norm(m.church)}`);
      keys.forEach((k) => groups.set(k, [...(groups.get(k) || []), m]));
    });
    const seen = new Set<string>();
    return Array.from(groups.entries())
      .filter(([, list]) => list.length > 1)
      .map(([k, list]) => ({
        groupKey: list.map((m) => m.id).sort().join('|'),
        reason: k.startsWith('p:') ? 'Same phone number' : 'Same name & branch',
        list,
      }))
      .filter((g) => {
        if (seen.has(g.groupKey)) return false;
        seen.add(g.groupKey);
        return true;
      });
  }, [members]);

  const executeMerge = async () => {
    if (!mergeTarget) return;
    setMerging(true);
    const { primary, duplicate } = mergeTarget;
    const res = await mergeMembersInSupabase(primary.id, duplicate.id);
    setMerging(false);
    setMergeTarget(null);
    if (res.success) {
      toast.showSuccess(
        'Members merged',
        `${duplicate.fullName} merged into ${primary.fullName} (${res.movedAttendance ?? 0} attendance record(s) transferred).`,
      );
      onMembersMerged?.(primary.id, duplicate.id);
    } else {
      toast.showError('Merge failed', res.error || 'Could not merge duplicate members.');
    }
  };

  const roots = leaders
    .filter((l) => !l.parentLeaderId || !leaders.some((p) => p.id === l.parentLeaderId))
    .sort((a, b) => TYPE_ORDER.indexOf(a.leaderType) - TYPE_ORDER.indexOf(b.leaderType));
  const memberCount = (l: Leader) =>
    members.filter(
      (m) => m.invitedByLeaderId === l.id || (m.invitedBy || '').toLowerCase() === l.fullName.toLowerCase(),
    ).length;
  const renderNode = (l: Leader, depth = 0): React.ReactNode => (
    <div key={l.id} style={{ marginLeft: depth * 18 }} className="border-l-2 border-blue-100 pl-3 py-1">
      <div className="text-xs">
        <span className="font-bold text-slate-900">{l.fullName}</span>{' '}
        <span className="text-blue-700 font-semibold">· {l.leaderType}</span>{' '}
        <span className="text-slate-500">
          · {memberCount(l)} members{isGroupView ? ` · ${l.church}` : ''}
        </span>
      </div>
      {depth < 6 && leaders.filter((c) => c.parentLeaderId === l.id).map((c) => renderNode(c, depth + 1))}
    </div>
  );

  const goalKey = 'cekb_goals_' + (isGroupView ? 'group' : members[0]?.church || 'branch');
  const [goals, setGoals] = useState<{ checkins: number; firstTimers: number; members: number }>(() => {
    try {
      return JSON.parse(localStorage.getItem(goalKey) || '');
    } catch {
      return { checkins: 0, firstTimers: 0, members: 0 };
    }
  });
  const saveGoal = (k: keyof typeof goals, v: number) => {
    const n = { ...goals, [k]: v };
    setGoals(n);
    localStorage.setItem(goalKey, JSON.stringify(n));
  };
  const monthStart = new Date().toISOString().slice(0, 8) + '01';
  const progress = {
    checkins: attendanceRecords.filter((r) => (r.date || '') >= monthStart).length,
    firstTimers: members.filter((m) => isFirstTimer(m, attendanceRecords) && (m.joinDate || '') >= monthStart).length,
    members: members.length,
  };

  const [health, setHealth] = useState<{ emails: any[]; blocked: any[] } | null>(null);
  useEffect(() => {
    if (tab !== 'health' || health) return;
    const c: any = getSupabase();
    if (!c) return;
    Promise.all([
      c
        .from('email_send_log')
        .select('*')
        .in('status', ['failed', 'dlq', 'bounced', 'suppressed'])
        .order('created_at', { ascending: false })
        .limit(50),
      c.from('request_rate_limits').select('*').order('updated_at', { ascending: false }).limit(200),
    ]).then(([e, r]: any[]) =>
      setHealth({
        emails: e.data || [],
        blocked: (r.data || []).filter((x: any) => x.request_count > 5),
      }),
    );
  }, [tab, health]);

  const tabs = [
    ...(isGroupView ? [['compare', 'Branch comparison'] as const] : []),
    ['structure', 'Leader structure'] as const,
    ['goals', 'Growth goals'] as const,
    ...(isGroupView ? [['health', 'Failed emails & blocks'] as const] : []),
    ['duplicates', `Possible duplicates (${duplicates.length})`] as const,
  ];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
              tab === k ? 'bg-blue-700 text-white' : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="p-4 sm:p-5 max-h-[420px] overflow-y-auto">
        {tab === 'compare' && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Check-ins in the last 30 days, with members, first timers and leaders per branch.
            </p>
            {comparison.map(([name, v]) => (
              <div key={name}>
                <div className="flex justify-between text-xs">
                  <span className="font-bold text-slate-900">{name}</span>
                  <span className="text-slate-500">
                    {v.members} members · {v.firstTimers} first timers · {v.leaders} leaders
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <div
                    className="h-2.5 bg-blue-600 rounded-full"
                    style={{ width: `${(v.checkins / maxCheck) * 100}%`, minWidth: 4 }}
                  />
                  <span className="text-xs font-bold text-blue-800">{v.checkins}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === 'structure' &&
          (roots.length ? (
            roots.map((r) => renderNode(r))
          ) : (
            <p className="text-xs text-slate-500">No leaders registered yet.</p>
          ))}
        {tab === 'health' &&
          (!health ? (
            <p className="text-xs text-slate-500">Loading…</p>
          ) : (
            <div className="space-y-4 text-xs">
              <div>
                <h4 className="font-bold text-slate-900 mb-1">Emails that failed ({health.emails.length})</h4>
                {health.emails.length === 0 ? (
                  <p className="text-slate-500">No failed emails recently.</p>
                ) : (
                  health.emails.map((e: any) => (
                    <div key={e.id} className="py-1 border-b border-slate-100">
                      <span className="font-semibold">{e.recipient_email}</span> · {e.template_name} ·{' '}
                      <span className="text-red-600">{e.status}</span> ·{' '}
                      {new Date(e.created_at).toLocaleString()}
                      {e.error_message ? ` — ${e.error_message}` : ''}
                    </div>
                  ))
                )}
              </div>
              <div>
                <h4 className="font-bold text-slate-900 mb-1">
                  Busy or blocked attempts ({health.blocked.length})
                </h4>
                <p className="text-slate-500 mb-1">
                  Repeated sign-in, check-in or email attempts in a short time. Normal visitors rarely appear here.
                </p>
                {health.blocked.length === 0 ? (
                  <p className="text-slate-500">Nothing unusual.</p>
                ) : (
                  health.blocked.map((b: any) => (
                    <div key={b.bucket_key} className="py-1 border-b border-slate-100">
                      <span className="font-semibold">{String(b.bucket_key).split(':')[0]}</span> ·{' '}
                      {b.request_count} attempts · {new Date(b.updated_at).toLocaleString()}
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        {tab === 'goals' && (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">
              Set targets and watch progress. Check-ins and first timers count this month. Goals are saved on this
              device.
            </p>
            {(
              [
                ['checkins', 'Check-ins this month'],
                ['firstTimers', 'New first timers this month'],
                ['members', 'Total members'],
              ] as const
            ).map(([k, label]) => {
              const target = goals[k] || 0;
              const pct = target ? Math.min(100, Math.round((progress[k] / target) * 100)) : 0;
              return (
                <div key={k}>
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-bold text-slate-900">{label}</span>
                    <span className="flex items-center gap-1 text-slate-600">
                      {progress[k]} of
                      <input
                        type="number"
                        min={0}
                        value={target || ''}
                        placeholder="goal"
                        onChange={(e) => saveGoal(k, Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0))}
                        aria-label={`${label} goal`}
                        className="w-16 border border-slate-200 rounded-lg px-1.5 py-0.5 text-xs"
                      />
                    </span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-full mt-1">
                    <div className="h-2.5 bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  {target > 0 && <div className="text-[11px] text-slate-500 mt-0.5">{pct}% reached</div>}
                </div>
              );
            })}
          </div>
        )}
        {tab === 'duplicates' &&
          (duplicates.length === 0 ? (
            <p className="text-xs text-slate-500">No possible duplicate members found.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">
                Select the primary record to keep, then merge duplicates into it. All attendance history, follow-ups,
                and profile details are preserved automatically.
              </p>
              {duplicates.map((g) => {
                const selectedPrimaryId = primaryByGroup[g.groupKey] || g.list[0]?.id;
                const primaryMember = g.list.find((m) => m.id === selectedPrimaryId) || g.list[0];
                return (
                  <div key={g.groupKey} className="border border-amber-200 bg-amber-50/70 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-900">{g.reason}</span>
                      <span className="text-[11px] text-amber-800">{g.list.length} records</span>
                    </div>
                    <div className="space-y-1.5">
                      {g.list.map((m) => {
                        const isPrimary = m.id === primaryMember.id;
                        const attCount = attendanceRecords.filter((r) => r.memberId === m.id).length;
                        return (
                          <div
                            key={m.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs border ${
                              isPrimary ? 'bg-white border-blue-300' : 'bg-white/70 border-amber-200/70'
                            }`}
                          >
                            <label className="flex items-center gap-2 cursor-pointer min-w-0">
                              <input
                                type="radio"
                                name={`dup-primary-${g.groupKey}`}
                                checked={isPrimary}
                                onChange={() =>
                                  setPrimaryByGroup((prev) => ({ ...prev, [g.groupKey]: m.id }))
                                }
                                className="accent-blue-700"
                              />
                              <span className="truncate text-slate-800">
                                <strong>{m.fullName}</strong> · {m.phone || 'no phone'} · {m.church} ·{' '}
                                <span className="font-mono text-[11px] text-slate-500">{m.id}</span> ·{' '}
                                <span className="text-slate-600">{attCount} check-ins</span>
                              </span>
                            </label>
                            {isPrimary ? (
                              <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                                Primary (Keep)
                              </span>
                            ) : (
                              <Button
                                variant="secondary"
                                className="px-2.5 py-1 text-[11px]"
                                disabled={merging}
                                onClick={() => setMergeTarget({ primary: primaryMember, duplicate: m })}
                              >
                                Merge into Primary
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
      </div>

      <ActionDialog
        open={Boolean(mergeTarget)}
        title="Merge Duplicate Members"
        message={
          mergeTarget
            ? `Merge "${mergeTarget.duplicate.fullName}" (${mergeTarget.duplicate.id}) into "${mergeTarget.primary.fullName}" (${mergeTarget.primary.id})?\n\nAttendance records, follow-ups, and missing profile fields will transfer to the primary record, and the duplicate entry will be removed.`
            : ''
        }
        confirmLabel="Merge Records"
        busy={merging}
        onCancel={() => setMergeTarget(null)}
        onConfirm={() => void executeMerge()}
      />
    </div>
  );
};
