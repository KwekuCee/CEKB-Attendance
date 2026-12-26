import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  MY_PASS_STORAGE_KEY,
  getSavedMyPasses,
  saveMyPass,
  removeSavedMyPass,
} from '../src/utils/myPassStorage';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

const read = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

test('myPassStorage saves, deduplicates, caps at 6 passes, and removes cleanly', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(getSavedMyPasses(storage), []);

  saveMyPass(
    {
      memberId: 'CE-1001',
      fullName: 'Kwame Mensah',
      phone: '+233241234567',
      church: 'DCYC Macarios',
      lastServiceType: 'Sunday Service',
    },
    storage,
  );
  assert.equal(getSavedMyPasses(storage).length, 1);
  assert.equal(getSavedMyPasses(storage)[0].memberId, 'CE-1001');

  // Re-saving same memberId (case-insensitive) updates & moves to front without duplicating
  saveMyPass(
    {
      memberId: 'CE-1002',
      fullName: 'Ama Owusu',
      phone: '+233201111111',
      church: 'DCYC Macarios',
    },
    storage,
  );
  const updated = saveMyPass(
    {
      memberId: 'ce-1001',
      fullName: 'Kwame Mensah Updated',
      phone: '+233241234567',
      church: 'DCYC Macarios',
      lastServiceType: 'Night of Bliss',
    },
    storage,
  );
  assert.equal(updated.length, 2);
  assert.equal(updated[0].fullName, 'Kwame Mensah Updated');
  assert.equal(updated[0].lastServiceType, 'Night of Bliss');

  // Cap at 6 passes on shared browsers
  for (let i = 3; i <= 8; i++) {
    saveMyPass(
      {
        memberId: `CE-100${i}`,
        fullName: `Member ${i}`,
        phone: `+23324000000${i}`,
        church: 'DCYC Macarios',
      },
      storage,
    );
  }
  const capped = getSavedMyPasses(storage);
  assert.equal(capped.length, 6);
  assert.equal(capped[0].memberId, 'CE-1008');

  // Remove until empty deletes storage key
  for (const p of capped) {
    removeSavedMyPass(p.memberId, storage);
  }
  assert.equal(storage.getItem(MY_PASS_STORAGE_KEY), null);
});

test('myPassStorage handles corrupted JSON safely without throwing', () => {
  const storage = createMemoryStorage();
  storage.setItem(MY_PASS_STORAGE_KEY, '{not valid json');
  assert.deepEqual(getSavedMyPasses(storage), []);
});

test('Moolre markTransactionPaid checks DB errors before reporting success and PaymentModal exposes Check Status', () => {
  const moolreFn = read('supabase/functions/moolre-payments/index.ts');
  assert.match(moolreFn, /const\s*\{\s*error:\s*txUpdateErr\s*\}\s*=\s*await admin\s*\.from\('payment_transactions'\)/);
  assert.match(moolreFn, /if\s*\(txUpdateErr\)/);
  assert.match(moolreFn, /const\s*\{\s*error:\s*subErr\s*\}\s*=\s*await admin\.from\('church_subscriptions'\)\.upsert\(/);
  assert.match(moolreFn, /if\s*\(subErr\)/);

  const modal = read('src/components/PaymentModal.tsx');
  assert.match(modal, /handleManualStatusCheck/);
  assert.match(modal, /Check Status/);
});

test('portal-db exposes publicServiceTypes and enforces church ownership on service program edits', () => {
  const portalFn = read('supabase/functions/portal-db/index.ts');
  assert.match(portalFn, /case 'publicServiceTypes':/);
  assert.match(portalFn, /case 'addChurchServiceType':/);
  assert.match(portalFn, /case 'deleteChurchServiceType':/);
  assert.match(portalFn, /async function handlePublicServiceTypes\(/);
  assert.match(portalFn, /async function handleAddChurchServiceType\(/);
  assert.match(portalFn, /async function handleDeleteChurchServiceType\(/);
  assert.match(portalFn, /async function handleSaveServiceTiming\(/);

  const migration = read('supabase/migrations/20261226000000_church_specific_service_types.sql');
  assert.match(migration, /uq_service_types_global_name/);
  assert.match(migration, /uq_service_types_church_name/);
});

test('PublicPortal wires church-scoped service types and browser-saved My Code pass', () => {
  const portal = read('src/components/PublicPortal.tsx');
  assert.match(portal, /fetchServiceTypeCatalogFromSupabase/);
  assert.match(portal, /churchCustomServiceTypes/);
  assert.match(portal, /saveMyPass\(/);
  assert.match(portal, /<MyCodeModal/);
  assert.match(portal, /hasSavedPass=\{savedPasses\.length > 0\}/);
  assert.match(portal, /My Code/);

  const hero = read('src/components/HeroSection.tsx');
  assert.match(hero, /hasSavedPass\?: boolean/);
  assert.match(hero, /onOpenMyCode\?: \(\) => void/);
  assert.match(hero, /My Code/);

  const modal = read('src/components/MyCodeModal.tsx');
  assert.match(modal, /QRCode\.toDataURL/);
  assert.doesNotMatch(modal, /api\.qrserver\.com|chart\.googleapis\.com/i);
});
