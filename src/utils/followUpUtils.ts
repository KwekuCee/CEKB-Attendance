import type { AttendanceRecord, Member } from '../types';
import { getMemberAttendanceCount } from './memberStatus';

export const FOLLOW_UP_STATUSES = [
  'Pending',
  'Called',
  'WhatsApp Sent',
  'Visited',
  'Resolved',
] as const;

export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

const STATUS_PREFIX_RE = /^\[(Pending|Called|WhatsApp Sent|Visited|Resolved)\]\s*/i;

export function normalizeFollowUpStatus(status?: string | null): FollowUpStatus {
  const clean = String(status || '').trim().toLowerCase();
  const match = FOLLOW_UP_STATUSES.find((s) => s.toLowerCase() === clean);
  return match || 'Pending';
}

/**
 * Encodes follow-up status into the note text as a fallback when older DB schemas
 * do not yet have the dedicated follow_up_status column.
 */
export function encodeFollowUpNote(status: FollowUpStatus, note?: string | null): string {
  const cleaned = String(note || '').replace(STATUS_PREFIX_RE, '').trim();
  return cleaned ? `[${status}] ${cleaned}` : `[${status}]`;
}

export function decodeFollowUpNote(
  rawNote?: string | null,
  explicitStatus?: string | null,
): { status: FollowUpStatus; note: string } {
  const raw = String(rawNote || '');
  const match = raw.match(STATUS_PREFIX_RE);
  const parsedFromNote = match ? normalizeFollowUpStatus(match[1]) : null;
  const status = explicitStatus
    ? normalizeFollowUpStatus(explicitStatus)
    : parsedFromNote || 'Pending';
  const note = raw.replace(STATUS_PREFIX_RE, '').trim();
  return { status, note };
}

export type FirstTimerStage =
  | 'Visit 1'
  | 'Visit 2'
  | 'Foundation School'
  | 'Cell Placed'
  | 'Established';

export interface FirstTimerJourney {
  stage: FirstTimerStage;
  stepIndex: number; // 1 to 5
  totalSteps: number;
  visits: number;
  foundationClass: number;
  hasLeader: boolean;
  nextAction: string;
}

export function computeFirstTimerJourney(
  member: Member,
  attendanceRecords: AttendanceRecord[],
): FirstTimerJourney {
  const visits = getMemberAttendanceCount(member, attendanceRecords);
  const foundationClass = Math.max(0, Number(member.foundationClass || 0));
  const hasLeader = Boolean(
    member.invitedByLeaderId ||
      (member.invitedBy &&
        member.invitedBy.trim() !== '' &&
        member.invitedBy.toLowerCase() !== 'self-walkin' &&
        member.invitedBy.toLowerCase() !== 'direct / self'),
  );

  if (visits >= 3 && foundationClass >= 7 && hasLeader) {
    return {
      stage: 'Established',
      stepIndex: 5,
      totalSteps: 5,
      visits,
      foundationClass,
      hasLeader,
      nextAction: 'Ready for BSCT / Cell leadership pathway',
    };
  }
  if (visits >= 3 && hasLeader) {
    return {
      stage: 'Cell Placed',
      stepIndex: 4,
      totalSteps: 5,
      visits,
      foundationClass,
      hasLeader,
      nextAction:
        foundationClass < 7
          ? `Complete Foundation School (Class ${foundationClass}/7)`
          : 'Confirm cell attendance & assimilation',
    };
  }
  if (foundationClass >= 1) {
    return {
      stage: 'Foundation School',
      stepIndex: 3,
      totalSteps: 5,
      visits,
      foundationClass,
      hasLeader,
      nextAction: hasLeader
        ? `Continue Foundation School (${foundationClass}/7) and invite to cell`
        : 'Assign to a Cell / BSCT leader',
    };
  }
  if (visits >= 2) {
    return {
      stage: 'Visit 2',
      stepIndex: 2,
      totalSteps: 5,
      visits,
      foundationClass,
      hasLeader,
      nextAction: 'Enroll in Foundation School & confirm 3rd Sunday visit',
    };
  }
  return {
    stage: 'Visit 1',
    stepIndex: 1,
    totalSteps: 5,
    visits,
    foundationClass,
    hasLeader,
    nextAction: 'Call within 48 hours and invite back for 2nd visit',
  };
}
