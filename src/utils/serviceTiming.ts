export interface ServiceSchedule {
  id?: string;
  name: string;
  startTime?: string | null;
  lateAfterMinutes?: number | null;
  closeTime?: string | null;
  isActive?: boolean;
}

export interface LateArrivalResult {
  isLate: boolean;
  cutoffMinutes: number | null;
  cutoffLabel: string | null;
  minutesLate: number;
}

/**
 * Parses "HH:MM", "08:30 AM", "6:15 pm", or an ISO timestamp string into minutes since midnight.
 */
export function parseTimeToMinutes(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;

  // ISO date-time e.g. 2026-10-18T08:42:00.000Z
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.getHours() * 60 + parsed.getMinutes();
    }
  }

  const match = trimmed.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return hours * 60 + minutes;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const meridiem = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${String(hours12).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${meridiem}`;
}

export function formatTime24To12(value?: string | null): string {
  const mins = parseTimeToMinutes(value);
  return mins === null ? 'Not set' : formatMinutesAsClock(mins);
}

/**
 * Evaluates whether a check-in arrived past the service's late cutoff (startTime + lateAfterMinutes).
 * Always accepts check-ins (never blocks) and only flags arrivals strictly after cutoff.
 */
export function computeLateArrival(params: {
  checkInTime?: string | null;
  schedule?: ServiceSchedule | null;
}): LateArrivalResult {
  const { checkInTime, schedule } = params;
  const startMins = parseTimeToMinutes(schedule?.startTime);
  if (startMins === null) {
    return { isLate: false, cutoffMinutes: null, cutoffLabel: null, minutesLate: 0 };
  }
  const grace = Math.max(0, Number(schedule?.lateAfterMinutes ?? 15) || 0);
  const cutoffMinutes = startMins + grace;
  const cutoffLabel = formatMinutesAsClock(cutoffMinutes);

  const checkInMins = parseTimeToMinutes(checkInTime);
  if (checkInMins === null) {
    return { isLate: false, cutoffMinutes, cutoffLabel, minutesLate: 0 };
  }

  const diff = checkInMins - cutoffMinutes;
  return {
    isLate: diff > 0,
    cutoffMinutes,
    cutoffLabel,
    minutesLate: diff > 0 ? diff : 0,
  };
}

export function findServiceSchedule(
  serviceName: string | undefined,
  schedules: ServiceSchedule[],
): ServiceSchedule | null {
  if (!serviceName) return null;
  const target = serviceName.trim().toLowerCase();
  return schedules.find((s) => (s.name || '').trim().toLowerCase() === target) || null;
}
