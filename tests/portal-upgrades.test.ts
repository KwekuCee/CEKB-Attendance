import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeLateArrival,
  parseTimeToMinutes,
  formatTime24To12,
} from '../src/utils/serviceTiming';
import {
  computeFirstTimerJourney,
  decodeFollowUpNote,
  encodeFollowUpNote,
} from '../src/utils/followUpUtils';
import {
  collectSubtreeLeaderKeys,
  computeBranchComparison,
} from '../src/utils/goalsAndTree';
import { buildLeaderAttendanceTree } from '../src/utils/analyticsUtils';
import type { AttendanceRecord, ChurchBranch, Leader, Member } from '../src/types';

test('Service timing accepts check-ins and flags arrivals strictly after start + grace as Late', () => {
  const sunday = { name: 'Sunday Service', startTime: '08:00', lateAfterMinutes: 15 };

  assert.equal(parseTimeToMinutes('08:00'), 480);
  assert.equal(parseTimeToMinutes('08:15 AM'), 495);
  assert.equal(parseTimeToMinutes('06:30 PM'), 1110);
  assert.equal(formatTime24To12('18:00'), '06:00 PM');

  // On time (before start and exactly at cutoff)
  assert.equal(computeLateArrival({ checkInTime: '07:55 AM', schedule: sunday }).isLate, false);
  assert.equal(computeLateArrival({ checkInTime: '08:15 AM', schedule: sunday }).isLate, false);

  // Late (1 minute past cutoff)
  const late = computeLateArrival({ checkInTime: '08:16 AM', schedule: sunday });
  assert.equal(late.isLate, true);
  assert.equal(late.minutesLate, 1);
  assert.equal(late.cutoffLabel, '08:15 AM');

  // No configured start time -> never late
  assert.equal(
    computeLateArrival({ checkInTime: '11:30 AM', schedule: { name: 'Special', startTime: null } }).isLate,
    false,
  );
});

test('Follow-up note encoding preserves status and clean note text across legacy and migrated schemas', () => {
  const encoded = encodeFollowUpNote('Visited', 'Prayed with family at home');
  assert.equal(encoded, '[Visited] Prayed with family at home');

  const decodedLegacy = decodeFollowUpNote(encoded, null);
  assert.equal(decodedLegacy.status, 'Visited');
  assert.equal(decodedLegacy.note, 'Prayed with family at home');

  const decodedMigrated = decodeFollowUpNote(encoded, 'Resolved');
  assert.equal(decodedMigrated.status, 'Resolved');
  assert.equal(decodedMigrated.note, 'Prayed with family at home');
});

test('First-Timer Journey tracks all 5 assimilation steps accurately', () => {
  const baseMember: Member = {
    id: 'M-1',
    fullName: 'Grace Mensah',
    phone: '0241112222',
    role: 'First Timer',
    occupation: 'Nurse',
    education: 'Tertiary',
    location: 'Korle Bu',
    church: 'MAKARIOS CHURCH',
    invitedBy: 'Leader Ama',
    invitedByLeaderId: 'L-1',
    joinDate: '2026-10-01',
    initials: 'GM',
    serviceCount: 1,
    foundationClass: 0,
    status: 'First Timer',
  };

  assert.equal(computeFirstTimerJourney(baseMember, []).stage, 'Visit 1');
  assert.equal(computeFirstTimerJourney({ ...baseMember, serviceCount: 2 }, []).stage, 'Visit 2');
  assert.equal(
    computeFirstTimerJourney({ ...baseMember, serviceCount: 2, foundationClass: 3 }, []).stage,
    'Foundation School',
  );
  assert.equal(
    computeFirstTimerJourney({ ...baseMember, serviceCount: 3, foundationClass: 4 }, []).stage,
    'Cell Placed',
  );
  assert.equal(
    computeFirstTimerJourney({ ...baseMember, serviceCount: 4, foundationClass: 7 }, []).stage,
    'Established',
  );
});

test('Branch comparison calculates MTD attendance vs goals, first-timer progress, and late rates', () => {
  const churches: ChurchBranch[] = [
    {
      id: 'C-1',
      name: 'MAKARIOS CHURCH',
      pastor: 'Pastor Michael',
      membersCount: 2,
      status: 'Active',
      zone: 'Zone 1',
      pcfCount: 1,
      cellCount: 1,
      bsctCount: 1,
    },
  ];
  const members: Member[] = [
    {
      id: 'M-1',
      fullName: 'Member One',
      phone: '0240000001',
      role: 'Member',
      occupation: '',
      education: '',
      location: '',
      church: 'MAKARIOS CHURCH',
      joinDate: '2026-09-01',
      initials: 'MO',
      serviceCount: 5,
      foundationClass: 7,
      status: 'General Member',
    },
    {
      id: 'M-2',
      fullName: 'First Timer Two',
      phone: '0240000002',
      role: 'First Timer',
      occupation: '',
      education: '',
      location: '',
      church: 'MAKARIOS CHURCH',
      joinDate: '2026-10-12',
      initials: 'FT',
      serviceCount: 1,
      foundationClass: 0,
      status: 'First Timer',
    },
  ];
  const leaders: Leader[] = [
    {
      id: 'L-PCF',
      fullName: 'PCF Kofi',
      email: 'kofi@test.org',
      contact: '0240000009',
      dob: '',
      location: '',
      leaderType: 'PCF Leader',
      cellOrPcfName: 'Grace PCF',
      church: 'MAKARIOS CHURCH',
      isAppointed: true,
      downstreamCount: 1,
      promotionStatus: 'None',
      joinedDate: '2025-01-01',
      initials: 'PK',
    },
    {
      id: 'L-CELL',
      fullName: 'Cell Ama',
      email: 'ama@test.org',
      contact: '0240000010',
      dob: '',
      location: '',
      leaderType: 'Cell Leader',
      cellOrPcfName: 'Faith Cell',
      church: 'MAKARIOS CHURCH',
      parentLeaderId: 'L-PCF',
      isAppointed: true,
      downstreamCount: 0,
      promotionStatus: 'None',
      joinedDate: '2025-02-01',
      initials: 'CA',
    },
  ];
  const attendance: AttendanceRecord[] = [
    {
      id: 'A-1',
      memberId: 'M-1',
      memberName: 'Member One',
      memberRole: 'Member',
      serviceType: 'Sunday Service',
      timestamp: '08:05 AM',
      date: '2026-10-12',
      verifiedBy: 'Usher',
      status: 'Confirmed',
      church: 'MAKARIOS CHURCH',
      checkInMethod: 'QR Scan',
      isLate: false,
    },
    {
      id: 'A-2',
      memberId: 'M-2',
      memberName: 'First Timer Two',
      memberRole: 'First Timer',
      serviceType: 'Sunday Service',
      timestamp: '08:35 AM',
      date: '2026-10-12',
      verifiedBy: 'Usher',
      status: 'Confirmed',
      church: 'MAKARIOS CHURCH',
      checkInMethod: 'QR Scan',
      isLate: true,
    },
  ];

  const rows = computeBranchComparison({
    churches,
    members,
    leaders,
    attendanceRecords: attendance,
    goals: {
      'MAKARIOS CHURCH': {
        churchName: 'MAKARIOS CHURCH',
        monthlyAttendanceGoal: 10,
        monthlyFirstTimerGoal: 5,
      },
    },
    monthKey: '2026-10',
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].mtdAttendance, 2);
  assert.equal(rows[0].attendanceGoalPct, 20);
  assert.equal(rows[0].mtdFirstTimers, 1);
  assert.equal(rows[0].firstTimerGoalPct, 20);
  assert.equal(rows[0].lateCount, 1);
  assert.equal(rows[0].lateRatePct, 50);

  const tree = buildLeaderAttendanceTree(members, leaders, attendance, '2026-10-12');
  const pcfNode = tree.nodes.find((n) => n.id === 'L-PCF');
  const subtree = collectSubtreeLeaderKeys(pcfNode);
  assert.equal(subtree.ids.has('L-PCF'), true);
  assert.equal(subtree.ids.has('L-CELL'), true);
});

test('portal-db enforces role permissions on manual mark-paid, billing receipts, branch goals, and leader follow-ups', () => {
  const portalDb = fs.readFileSync('supabase/functions/portal-db/index.ts', 'utf8');
  assert.ok(portalDb.includes("if (op === 'manualMarkChurchPaid')"));
  assert.ok(portalDb.includes("case 'getChurchBillingHistory':"));
  assert.ok(portalDb.includes("session.role !== 'Church Pastor' && session.role !== 'Church Admin'"));
  assert.ok(portalDb.includes("session.role !== 'Superadmin' && session.role !== 'Church Pastor'"));
  assert.ok(portalDb.includes("case 'saveAbsenceFollowUp':"));
  assert.ok(portalDb.includes("case 'saveServiceTiming':"));
});
