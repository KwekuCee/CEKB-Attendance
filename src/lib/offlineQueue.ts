import type { AttendanceRecord } from '../types';

export const OFFLINE_QUEUE_KEY = 'cekb_offline_attendance';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Storage unavailable (private browsing / SSR / tests)
  }
  return null;
}

/**
 * Natural deduplication key matching the server's unique daily attendance index:
 * (memberId, YYYY-MM-DD, normalized serviceType).
 */
export function offlineDedupeKey(record: Pick<AttendanceRecord, 'memberId' | 'date' | 'serviceType'>): string {
  const memberId = String(record.memberId || '').trim();
  const datePart = String(record.date || '').slice(0, 10);
  const service = String(record.serviceType || 'Sunday Service').trim().toLowerCase();
  return `${memberId}::${datePart}::${service}`;
}

export function readOfflineQueue(storage: StorageLike | null = getDefaultStorage()): AttendanceRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeOfflineQueue(
  records: AttendanceRecord[],
  storage: StorageLike | null = getDefaultStorage(),
  onNotify?: () => void
): void {
  if (!storage) return;
  try {
    storage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(records));
    onNotify?.();
  } catch {
    // Quota exceeded or storage blocked
  }
}

/**
 * Enqueue an offline attendance scan while deduplicating by both record ID and
 * (memberId, date, serviceType) so repeated offline scans never duplicate check-ins.
 */
export function enqueueOfflineCheckIn(
  record: AttendanceRecord,
  storage: StorageLike | null = getDefaultStorage(),
  onNotify?: () => void
): AttendanceRecord[] {
  const targetKey = offlineDedupeKey(record);
  const filtered = readOfflineQueue(storage).filter(
    r => r.id !== record.id && offlineDedupeKey(r) !== targetKey
  );
  const next = [...filtered, record];
  writeOfflineQueue(next, storage, onNotify);
  return next;
}

/** Remove a single synced record from the persisted offline queue. */
export function removeOfflineCheckIn(
  record: Pick<AttendanceRecord, 'id' | 'memberId' | 'date' | 'serviceType'>,
  storage: StorageLike | null = getDefaultStorage(),
  onNotify?: () => void
): AttendanceRecord[] {
  const targetKey = offlineDedupeKey(record);
  const next = readOfflineQueue(storage).filter(
    r => r.id !== record.id && offlineDedupeKey(r) !== targetKey
  );
  writeOfflineQueue(next, storage, onNotify);
  return next;
}

/**
 * Crash-safe transactional flush: each queued scan is removed from storage ONLY
 * after `senderFn` resolves true, so closing the tab or losing signal mid-sync
 * never drops unsent check-ins.
 */
export async function flushOfflineQueue(
  senderFn: (record: AttendanceRecord) => Promise<boolean>,
  options: {
    isOnline?: boolean;
    storage?: StorageLike | null;
    onNotify?: () => void;
  } = {}
): Promise<{ sent: number; remaining: number }> {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const isOnline =
    options.isOnline !== undefined
      ? options.isOnline
      : typeof navigator === 'undefined'
      ? true
      : navigator.onLine;

  const snapshot = readOfflineQueue(storage);
  if (!isOnline || snapshot.length === 0) {
    return { sent: 0, remaining: snapshot.length };
  }

  let sent = 0;
  for (const record of snapshot) {
    let ok = false;
    try {
      ok = await senderFn(record);
    } catch {
      ok = false;
    }
    if (ok) {
      sent += 1;
      removeOfflineCheckIn(record, storage);
    }
  }

  const remaining = readOfflineQueue(storage).length;
  options.onNotify?.();
  return { sent, remaining };
}
