/**
 * Shared ID generation and member identity matching helpers.
 */

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a collision-resistant member ID (e.g. CE-8K4P9M2X).
 * 32^8 = >1 trillion combinations, eliminating 4-digit collision risk.
 */
export function generateMemberId(prefix = 'CE'): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  }
  return `${prefix}-${code}`;
}

/**
 * Normalizes a phone number to its core trailing 9 digits (Ghana local format)
 * so '+233 24 123 4567', '0241234567', and '233241234567' compare equal.
 */
export function normalizePhoneKey(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 9) return digits.slice(-9);
  return digits;
}

/**
 * Finds an existing member strictly within the target church branch.
 * Prevents cross-church overwrites and family-member collisions:
 * 1. Exact fullName + church match (with optional phone match if both present)
 * 2. Exact fullName + matching phone inside the same church
 * 3. Never matches two different people who merely share a family phone number
 *    or share a common name in a different church.
 */
export function findExistingChurchMember<T extends { fullName?: string; phone?: string; church?: string }>(
  members: T[],
  input: { fullName: string; phone?: string; church: string },
): T | undefined {
  const targetName = String(input.fullName || '').trim().toLowerCase();
  const targetChurch = String(input.church || '').trim().toLowerCase();
  const targetPhone = normalizePhoneKey(input.phone);

  if (!targetName || !targetChurch) return undefined;

  const sameChurch = members.filter(
    (m) => m && String(m.church || '').trim().toLowerCase() === targetChurch,
  );

  // 1. Strongest match: same church + same full name + same phone
  if (targetPhone.length >= 9) {
    const exactBoth = sameChurch.find(
      (m) =>
        String(m.fullName || '').trim().toLowerCase() === targetName &&
        normalizePhoneKey(m.phone) === targetPhone,
    );
    if (exactBoth) return exactBoth;
  }

  // 2. Same church + exact full name (only when phone is empty or matches)
  const exactName = sameChurch.find((m) => {
    if (String(m.fullName || '').trim().toLowerCase() !== targetName) return false;
    const existingPhone = normalizePhoneKey(m.phone);
    return !targetPhone || !existingPhone || existingPhone === targetPhone;
  });
  return exactName;
}
