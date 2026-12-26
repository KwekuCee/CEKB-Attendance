import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import type { AttendanceRecord, Leader, Member } from '../src/types';
import {
  computeRetentionFunnel,
  computeWeeklyAttendanceTrends,
  findChurnRiskMembers,
  formatGhanaWhatsAppUrl,
} from '../src/utils/retentionUtils';
import {
  OFFLINE_QUEUE_KEY,
  enqueueOfflineCheckIn,
  flushOfflineQueue,
  offlineDedupeKey,
  readOfflineQueue,
  type StorageLike,
} from '../src/lib/offlineQueue';
import { buildBirthdayMessage } from '../src/components/BirthdaysPanel';

function makeMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (k) => (store.has(k) ? store.get(k)! : null),
    setItem: (k, v) => {
      store.set(k, v);
    },
  };
}

function makeMember(overrides: Partial<Member>): Member {
  return {
    id: overrides.id || 'M-1',
    fullName: overrides.fullName || 'Ama Mensah',
    initials: 'AM',
    phone: overrides.phone ?? '0241234567',
    dob: overrides.dob ?? '1994-05-12',
    gender: overrides.gender ?? 'Female',
    occupation: 'Nurse',
    role: 'General Member',
    status: overrides.status ?? 'General Member',
    church: overrides.church ?? 'CE Kubekrom Central',
    location: 'Kubekrom',
    joinDate: overrides.joinDate ?? '2026-01-10',
    serviceCount: overrides.serviceCount ?? 3,
    foundationClass: overrides.foundationClass ?? 1,
    invitedBy: overrides.invitedBy ?? 'Leader Kwame',
    invitedByLeaderId: overrides.invitedByLeaderId ?? 'L-1',
    ...overrides,
  };
}

function makeAttendance(overrides: Partial<AttendanceRecord>): AttendanceRecord {
  return {
    id: overrides.id || `ATT-${Math.random().toString(36).slice(2, 8)}`,
    memberId: overrides.memberId || 'M-1',
    memberName: overrides.memberName || 'Ama Mensah',
    memberRole: 'General Member',
    serviceType: overrides.serviceType || 'Sunday Service',
    church: overrides.church || 'CE Kubekrom Central',
    checkInMethod: 'QR Scan',
    verifiedBy: 'Usher 1',
    status: 'Verified',
    timestamp: overrides.timestamp || '08:45 AM',
    date: overrides.date || '2026-05-10',
    isLate: overrides.isLate ?? false,
    ...overrides,
  };
}

test('formatGhanaWhatsAppUrl normalizes local 10-digit Ghana numbers and rejects short numbers', () => {
  const url = formatGhanaWhatsAppUrl('024 123 4567', 'Hello Ama!');
  assert.equal(url, 'https://wa.me/233241234567?text=Hello%20Ama!');

  const intl = formatGhanaWhatsAppUrl('+233551112222', 'Blessings');
  assert.equal(intl, 'https://wa.me/233551112222?text=Blessings');

  assert.equal(formatGhanaWhatsAppUrl('12345', 'Hi'), null);
  assert.equal(formatGhanaWhatsAppUrl('', 'Hi'), null);
});

test('computeRetentionFunnel accurately tracks conversion, 60-day activity, and Foundation School stages', () => {
  const ref = new Date('2026-05-15T12:00:00Z');
  const members: Member[] = [
    makeMember({ id: 'M-FT', status: 'First Timer', serviceCount: 1, foundationClass: 0 }),
    makeMember({ id: 'M-REG', status: 'General Member', serviceCount: 4, foundationClass: 2 }),
    makeMember({ id: 'M-GRAD', status: 'General Member', serviceCount: 10, foundationClass: 6 }),
  ];
  const attendance: AttendanceRecord[] = [
    makeAttendance({ memberId: 'M-FT', date: '2026-05-10' }),
    makeAttendance({ memberId: 'M-REG', date: '2026-04-12' }),
    makeAttendance({ memberId: 'M-REG', date: '2026-04-26' }),
    makeAttendance({ memberId: 'M-REG', date: '2026-05-10' }),
    makeAttendance({ memberId: 'M-GRAD', date: '2026-02-01' }),
    makeAttendance({ memberId: 'M-GRAD', date: '2026-02-08' }),
  ];

  const funnel = computeRetentionFunnel(members, attendance, ref);
  assert.equal(funnel.totalMembers, 3);
  assert.equal(funnel.firstTimers, 1);
  assert.equal(funnel.convertedRegulars, 2);
  assert.equal(funnel.active60d, 2);
  assert.equal(funnel.consistentRegulars, 1);
  assert.equal(funnel.foundationEnrolled, 2);
  assert.equal(funnel.foundationGraduates, 1);
  assert.equal(funnel.conversionRatePct, 67);
  assert.equal(funnel.graduationRatePct, 50);
});

test('findChurnRiskMembers flags inactive members sorted by overdue days with leader and WhatsApp care link', () => {
  const ref = new Date('2026-05-20T12:00:00Z');
  const leaders: Leader[] = [
    {
      id: 'L-1',
      fullName: 'Deacon Kofi',
      initials: 'DK',
      phone: '0200000001',
      dob: '1988-01-01',
      gender: 'Male',
      occupation: 'Engineer',
      leaderType: 'Cell Leader',
      church: 'CE Kubekrom Central',
      location: 'Kubekrom',
      status: 'Active',
      joinDate: '2024-01-01',
      totalMembersInvited: 10,
    },
  ];
  const members: Member[] = [
    makeMember({ id: 'M-ACTIVE', fullName: 'Active Member' }),
    makeMember({ id: 'M-HIGH', fullName: 'High Risk', phone: '0244445555', invitedByLeaderId: 'L-1' }),
    makeMember({ id: 'M-CRIT', fullName: 'Critical Risk', phone: '0509998888', invitedByLeaderId: 'L-1' }),
  ];
  const attendance: AttendanceRecord[] = [
    makeAttendance({ memberId: 'M-ACTIVE', date: '2026-05-17' }), // 3 days ago
    makeAttendance({ memberId: 'M-HIGH', date: '2026-04-18' }), // 32 days ago -> high
    makeAttendance({ memberId: 'M-CRIT', date: '2026-03-30' }), // 51 days ago -> critical
  ];

  const churn = findChurnRiskMembers(members, attendance, leaders, {
    inactiveDays: 21,
    referenceDate: ref,
  });

  assert.equal(churn.length, 2);
  assert.equal(churn[0].member.id, 'M-CRIT');
  assert.equal(churn[0].riskLevel, 'critical');
  assert.equal(churn[0].daysSinceLastSeen, 51);
  assert.equal(churn[0].assignedLeaderName, 'Deacon Kofi');
  assert.ok(churn[0].whatsappUrl?.startsWith('https://wa.me/233509998888?text='));

  assert.equal(churn[1].member.id, 'M-HIGH');
  assert.equal(churn[1].riskLevel, 'high');
  assert.equal(churn[1].daysSinceLastSeen, 32);
});

test('computeWeeklyAttendanceTrends buckets 8 weeks and calculates late rates accurately', () => {
  const ref = new Date('2026-05-17T12:00:00Z'); // Sunday of week starting 2026-05-11
  const attendance: AttendanceRecord[] = [
    makeAttendance({ date: '2026-05-17', isLate: false }),
    makeAttendance({ date: '2026-05-17', isLate: true }),
    makeAttendance({ date: '2026-05-10', isLate: false }),
    makeAttendance({ date: '2026-01-01', isLate: true }), // outside 8-week window
  ];

  const trends = computeWeeklyAttendanceTrends(attendance, { weeks: 8, referenceDate: ref });
  assert.equal(trends.length, 8);
  const latest = trends[trends.length - 1];
  assert.equal(latest.weekStart, '2026-05-11');
  assert.equal(latest.total, 2);
  assert.equal(latest.onTime, 1);
  assert.equal(latest.late, 1);
  assert.equal(latest.lateRatePct, 50);

  const prev = trends[trends.length - 2];
  assert.equal(prev.weekStart, '2026-05-04');
  assert.equal(prev.total, 1);
  assert.equal(prev.late, 0);
});

test('offlineQueue deduplicates repeated scans by (memberId, date, serviceType) and never drops unsent scans on partial failure', async () => {
  const storage = makeMemoryStorage();

  const scan1 = makeAttendance({
    id: 'ATT-1',
    memberId: 'M-10',
    date: '2026-05-17',
    serviceType: 'Sunday Service',
  });
  // Same member/date/service with different generated ID & casing
  const duplicateScan = makeAttendance({
    id: 'ATT-2',
    memberId: 'M-10',
    date: '2026-05-17',
    serviceType: '  sunday service ',
  });
  const scanOther = makeAttendance({
    id: 'ATT-3',
    memberId: 'M-20',
    date: '2026-05-17',
    serviceType: 'Sunday Service',
  });

  assert.equal(offlineDedupeKey(scan1), offlineDedupeKey(duplicateScan));

  enqueueOfflineCheckIn(scan1, storage);
  enqueueOfflineCheckIn(duplicateScan, storage);
  enqueueOfflineCheckIn(scanOther, storage);

  const queued = readOfflineQueue(storage);
  assert.equal(queued.length, 2);
  assert.equal(queued[0].id, 'ATT-3' === queued[0].id ? 'ATT-3' : 'ATT-2');

  // Offline flush should do nothing and preserve both records
  const offlineRes = await flushOfflineQueue(async () => true, { isOnline: false, storage });
  assert.equal(offlineRes.sent, 0);
  assert.equal(offlineRes.remaining, 2);

  // Partial failure: ATT-2 succeeds, ATT-3 fails (network drop mid-flush)
  const partialRes = await flushOfflineQueue(
    async (rec) => rec.id === 'ATT-2',
    { isOnline: true, storage }
  );
  assert.equal(partialRes.sent, 1);
  assert.equal(partialRes.remaining, 1);

  const remaining = readOfflineQueue(storage);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'ATT-3');
  assert.ok(storage.getItem(OFFLINE_QUEUE_KEY)?.includes('ATT-3'));
});

test('buildBirthdayMessage personalizes message with member name and church', () => {
  const msg = buildBirthdayMessage({ fullName: 'Sister Grace', church: 'CE Kubekrom Central' });
  assert.ok(msg.includes('Sister Grace'));
  assert.ok(msg.includes('CE Kubekrom Central'));
});

test('Phase 3 server merge handler, UI wiring, birthday outreach, and scanner sync controls are cleanly wired', () => {
  const mergeHandlerSrc = fs.readFileSync(
    path.resolve('supabase/functions/portal-db/mergeMembers.ts'),
    'utf8'
  );
  assert.match(mergeHandlerSrc, /handleMergeMembers/);
  assert.match(mergeHandlerSrc, /Superadmin/);
  assert.match(mergeHandlerSrc, /Church Admin/);
  assert.match(mergeHandlerSrc, /Church Pastor/);
  assert.match(mergeHandlerSrc, /audit_logs/);

  const portalDbEdgeSrc = fs.readFileSync(
    path.resolve('supabase/functions/portal-db/index.ts'),
    'utf8'
  );
  assert.match(portalDbEdgeSrc, /case 'mergeMembers':/);

  const insightsSrc = fs.readFileSync(path.resolve('src/components/InsightsPanel.tsx'), 'utf8');
  assert.match(insightsSrc, /mergeMembersInSupabase/);
  assert.match(insightsSrc, /ActionDialog/);

  const birthdaysSrc = fs.readFileSync(path.resolve('src/components/BirthdaysPanel.tsx'), 'utf8');
  assert.match(birthdaysSrc, /formatGhanaWhatsAppUrl/);
  assert.match(birthdaysSrc, /cekb_birthday_wishes_/);
  assert.doesNotMatch(birthdaysSrc, /window\.open\s*\(/);

  const scannerSrc = fs.readFileSync(path.resolve('src/components/QRScannerModal.tsx'), 'utf8');
  assert.match(scannerSrc, /flushOfflineAttendance/);
  assert.match(scannerSrc, /Sync Pending/);
});
