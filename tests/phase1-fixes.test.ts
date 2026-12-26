import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateMemberId, normalizePhoneKey, findExistingChurchMember } from '../src/utils/idUtils';
import { loadLocalStore, saveLocalStore, runLocalPortal } from '../src/lib/portalDb';

// Minimal in-memory localStorage polyfill for Node test environment
const memoryStorage = new Map<string, string>();
if (typeof globalThis.localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (k: string) => memoryStorage.get(k) ?? null,
    setItem: (k: string, v: string) => { memoryStorage.set(k, String(v)); },
    removeItem: (k: string) => { memoryStorage.delete(k); },
    clear: () => { memoryStorage.clear(); },
  };
}

function seedPhase1Store() {
  memoryStorage.clear();
  const store = loadLocalStore();
  const devToken = 'dev-test-token';
  const leaderToken = 'leader-test-token';

  store.tables.churches = [
    { id: 'ch-1', name: 'CE Alpha', status: 'Healthy', zone: 'Zone 1' },
    { id: 'ch-2', name: 'CE Beta', status: 'Healthy', zone: 'Zone 1' },
    { id: 'ch-3', name: 'CE Exempt', status: 'Healthy', zone: 'Zone 1' },
  ];
  store.tables.portal_sessions = [
    {
      token: devToken,
      role: 'Developer',
      user_email: 'dev@test.local',
      user_name: 'Dev',
      church_name: null,
      church_id: null,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    },
    {
      token: leaderToken,
      role: 'Leader',
      user_email: 'leader@alpha.org',
      user_name: 'Sis Ama',
      church_name: 'CE Alpha',
      church_id: 'ch-1',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    },
  ];
  store.tables.admin_settings = [
    {
      setting_key: 'billing',
      setting_value: {
        enabled: true,
        monthlyFeeUsd: 50,
        monthlyFee: 550,
        graceDays: 5,
        testMode: false,
        exemptChurches: ['CE Exempt'],
      },
    },
    {
      setting_key: 'branch_goals',
      setting_value: {
        'CE Alpha': { monthlyAttendanceTarget: 200, monthlyFirstTimersTarget: 20 },
      },
    },
  ];
  saveLocalStore(store);
  return { devToken, leaderToken };
}

test('Phase 1: generates collision-resistant 8-character member IDs', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const id = generateMemberId('CE');
    assert.match(id, /^CE-[A-Z2-9]{8}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 500);
});

test('Phase 1: church-scoped member matching normalizes Ghana phones and blocks cross-church or family overwrites', () => {
  assert.equal(normalizePhoneKey('+233 24 123 4567'), '241234567');
  assert.equal(normalizePhoneKey('0241234567'), '241234567');
  assert.equal(normalizePhoneKey('233241234567'), '241234567');

  const members = [
    { id: 'CE-1', fullName: 'Emmanuel Mensah', phone: '0241234567', church: 'CE Korle Bu' },
    { id: 'CE-2', fullName: 'Emmanuel Mensah', phone: '0209998888', church: 'CE Dansoman' },
  ];

  const match = findExistingChurchMember(members, {
    fullName: 'emmanuel mensah',
    phone: '+233 24 123 4567',
    church: 'CE Korle Bu',
  });
  assert.equal(match?.id, 'CE-1');

  const otherBranch = findExistingChurchMember(members, {
    fullName: 'Emmanuel Mensah',
    phone: '0241234567',
    church: 'CE Tema',
  });
  assert.equal(otherBranch, undefined);

  const familyMember = findExistingChurchMember(members, {
    fullName: 'Grace Mensah',
    phone: '0241234567',
    church: 'CE Korle Bu',
  });
  assert.equal(familyMember, undefined);
});

test('Phase 1: verifyRegistrationCode validates GP27 group and GCYC27 registration codes server-side with zero hardcoded codes in UI components', async () => {
  seedPhase1Store();

  assert.deepEqual(await runLocalPortal({ action: 'verifyRegistrationCode', code: 'GP27' }), {
    valid: true,
    scope: 'group',
  });
  assert.deepEqual(await runLocalPortal({ action: 'verifyRegistrationCode', code: 'GCYC27' }), {
    valid: true,
    scope: 'registration',
  });
  assert.deepEqual(await runLocalPortal({ action: 'verifyRegistrationCode', code: 'GROUP26' }), {
    valid: false,
    scope: null,
  });
  assert.deepEqual(await runLocalPortal({ action: 'verifyRegistrationCode', code: 'YOM26' }), {
    valid: false,
    scope: null,
  });
  assert.deepEqual(await runLocalPortal({ action: 'verifyRegistrationCode', code: 'WRONG' }), {
    valid: false,
    scope: null,
  });

  const componentsDir = path.resolve(process.cwd(), 'src/components');
  for (const file of fs.readdirSync(componentsDir)) {
    if (!file.endsWith('.tsx') && !file.endsWith('.ts')) continue;
    const content = fs.readFileSync(path.join(componentsDir, file), 'utf8');
    assert.equal(content.includes('YOM26'), false, `Hardcoded YOM26 found in src/components/${file}`);
    assert.equal(content.includes('GCYC27'), false, `Hardcoded GCYC27 found in src/components/${file}`);
    assert.equal(content.includes('GP27'), false, `Hardcoded GP27 found in src/components/${file}`);
  }
});

test('Phase 1: Leaders can save and update evangelism records scoped to their own branch with church_id', async () => {
  const { leaderToken } = seedPhase1Store();

  const saveRes = await runLocalPortal(
    {
      action: 'saveEvangelismRecords',
      record: {
        id: 'ev-1',
        fullName: 'Kofi Mensah',
        phone: '0241112222',
        dateWon: '2026-10-19',
        leaderId: 'ldr-1',
        leaderName: 'Sis Ama',
        church: 'CE Beta', // spoofed branch must be ignored
        status: 'Soul Won',
      },
    },
    leaderToken,
  );
  assert.equal(saveRes.success, true);

  const saved = loadLocalStore().tables.evangelism_records.find((r: any) => r.id === 'ev-1');
  assert.ok(saved);
  assert.equal(saved.church, 'CE Alpha');
  assert.equal(saved.church_name, 'CE Alpha');
  assert.equal(saved.church_id, 'ch-1');

  const updateRes = await runLocalPortal(
    { action: 'updateEvangelismRecord', id: 'ev-1', updates: { status: 'Attended Church', memberId: 'CE-ABCD1234' } },
    leaderToken,
  );
  assert.equal(updateRes.success, true);
  const updated = loadLocalStore().tables.evangelism_records.find((r: any) => r.id === 'ev-1');
  assert.equal(updated.status, 'Attended Church');
  assert.equal(updated.member_id, 'CE-ABCD1234');
});

test('Phase 1: getRevenueSummary excludes exempt churches from unpaid count and partitions real vs test subscriptions', async () => {
  const { devToken } = seedPhase1Store();
  const now = new Date();
  const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const store = loadLocalStore();
  store.tables.payment_transactions = [
    { id: 'tx-real', church_name: 'CE Alpha', period, amount: 550, status: 'paid', is_test: false, created_at: now.toISOString() },
    { id: 'tx-test', church_name: 'CE Beta', period, amount: 550, status: 'paid', is_test: true, created_at: now.toISOString() },
  ];
  store.tables.church_subscriptions = [
    { id: 'sub-real', church_name: 'CE Alpha', period, amount: 550, status: 'paid', is_test: false },
    { id: 'sub-test', church_name: 'CE Beta', period, amount: 550, status: 'paid', is_test: true },
  ];
  saveLocalStore(store);

  const realSummary = await runLocalPortal({ action: 'devAction', op: 'getRevenueSummary', mode: 'real' }, devToken);
  assert.equal(realSummary.data.totalChurches, 3);
  assert.equal(realSummary.data.exemptChurchesCount, 1);
  assert.equal(realSummary.data.paidChurchesCount, 1);
  assert.equal(realSummary.data.unpaidChurchesCount, 1);

  const testSummary = await runLocalPortal({ action: 'devAction', op: 'getRevenueSummary', mode: 'test' }, devToken);
  assert.equal(testSummary.data.paidChurchesCount, 1);
  assert.equal(testSummary.data.unpaidChurchesCount, 1);
});

test('Phase 1: church renames and deletions cascade across billing, evangelism, goals, and exemptions', async () => {
  const { devToken } = seedPhase1Store();
  const store = loadLocalStore();
  store.tables.church_subscriptions = [{ id: 's1', church_name: 'CE Alpha', period: '2026-10', status: 'paid', amount: 550 }];
  store.tables.payment_transactions = [{ id: 'p1', church_name: 'CE Alpha', period: '2026-10', status: 'paid', amount: 550 }];
  store.tables.evangelism_records = [{ id: 'e1', church: 'CE Alpha', church_name: 'CE Alpha', full_name: 'Soul 1' }];
  store.tables.admin_settings[0].setting_value.exemptChurches.push('CE Alpha');
  saveLocalStore(store);

  await runLocalPortal(
    { action: 'devAction', op: 'updateChurch', id: 'ch-1', name: 'CE Alpha', newName: 'CE Alpha Central' },
    devToken,
  );
  const afterRename = loadLocalStore();
  assert.equal(afterRename.tables.church_subscriptions[0].church_name, 'CE Alpha Central');
  assert.equal(afterRename.tables.payment_transactions[0].church_name, 'CE Alpha Central');
  assert.equal(afterRename.tables.evangelism_records[0].church, 'CE Alpha Central');
  assert.equal(afterRename.tables.admin_settings[0].setting_value.exemptChurches.includes('CE Alpha Central'), true);
  assert.ok(afterRename.tables.admin_settings[1].setting_value['CE Alpha Central']);

  await runLocalPortal(
    { action: 'devAction', op: 'deleteChurch', id: 'ch-1', name: 'CE Alpha Central' },
    devToken,
  );
  const afterDelete = loadLocalStore();
  assert.equal(afterDelete.tables.church_subscriptions.length, 0);
  assert.equal(afterDelete.tables.payment_transactions.length, 0);
  assert.equal(afterDelete.tables.evangelism_records.length, 0);
  assert.equal(afterDelete.tables.admin_settings[0].setting_value.exemptChurches.includes('CE Alpha Central'), false);
  assert.equal(afterDelete.tables.admin_settings[1].setting_value['CE Alpha Central'], undefined);
});

test('Phase 1: Moolre payments enforces webhook verification, branch ownership, live credential guard, and HTML escaping', () => {
  const moolreSource = fs.readFileSync(path.resolve(process.cwd(), 'supabase/functions/moolre-payments/index.ts'), 'utf8');
  const moolreClientSource = fs.readFileSync(path.resolve(process.cwd(), 'supabase/functions/_shared/moolre-client.ts'), 'utf8');
  assert.match(moolreClientSource, /MOOLRE_WEBHOOK_SECRET/);
  assert.match(moolreSource, /moolreCfg\.webhookSecret/);
  assert.match(moolreSource, /\/open\/transact\/status/);
  assert.match(moolreSource, /canAccessTx\(session, tx\)/);
  assert.match(moolreSource, /Live Moolre credentials.*are not configured/);
  assert.match(moolreSource, /escHtml\(tx\.church_name\)/);

  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261019000000_phase1_security_integrity_fixes.sql'),
    'utf8',
  );
  assert.match(migrationSql, /DROP POLICY IF EXISTS "Allow anon and auth read on evangelism_records"/);
  assert.match(migrationSql, /CREATE POLICY "Server side access only"/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.rename_church_cascade/);
});
