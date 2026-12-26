// Saves a member's own digital attendance QR pass footprint on their browser
// (localStorage) so returning visitors can tap "My Code" immediately without
// searching for emails or downloaded images. Works offline once saved.

export const MY_PASS_STORAGE_KEY = 'cekb_my_qr_passes_v1';
const MAX_SAVED_PASSES = 6;

export interface SavedMyPass {
  memberId: string;
  fullName: string;
  phone: string;
  email?: string;
  church: string;
  role?: string;
  location?: string;
  occupation?: string;
  education?: string;
  foundationClass?: number;
  lastServiceType?: string;
  savedAt: string;
}

export function getSavedMyPasses(storage?: Pick<Storage, 'getItem'>): SavedMyPass[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(MY_PASS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedMyPass =>
        Boolean(item && typeof item.memberId === 'string' && item.memberId.trim() && typeof item.fullName === 'string'),
    );
  } catch {
    return [];
  }
}

export function saveMyPass(
  entry: Omit<SavedMyPass, 'savedAt'> & { savedAt?: string },
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): SavedMyPass[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  const memberId = String(entry.memberId || '').trim();
  const fullName = String(entry.fullName || '').trim();
  if (!memberId || !fullName) return getSavedMyPasses(store);

  const normalized: SavedMyPass = {
    memberId,
    fullName,
    phone: String(entry.phone || '').trim(),
    email: entry.email ? String(entry.email).trim() : undefined,
    church: String(entry.church || '').trim(),
    role: entry.role ? String(entry.role).trim() : 'Member',
    location: entry.location ? String(entry.location).trim() : undefined,
    occupation: entry.occupation ? String(entry.occupation).trim() : undefined,
    education: entry.education ? String(entry.education).trim() : undefined,
    foundationClass: typeof entry.foundationClass === 'number' ? entry.foundationClass : undefined,
    lastServiceType: entry.lastServiceType ? String(entry.lastServiceType).trim() : undefined,
    savedAt: entry.savedAt || new Date().toISOString(),
  };

  const existing = getSavedMyPasses(store).filter(
    (p) => p.memberId.toLowerCase() !== memberId.toLowerCase(),
  );
  const next = [normalized, ...existing].slice(0, MAX_SAVED_PASSES);

  if (store) {
    try {
      store.setItem(MY_PASS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota / private browsing errors
    }
  }
  return next;
}

export function removeSavedMyPass(
  memberId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): SavedMyPass[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  const key = String(memberId || '').trim().toLowerCase();
  const next = getSavedMyPasses(store).filter((p) => p.memberId.toLowerCase() !== key);

  if (store) {
    try {
      if (next.length === 0) store.removeItem(MY_PASS_STORAGE_KEY);
      else store.setItem(MY_PASS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
  return next;
}
