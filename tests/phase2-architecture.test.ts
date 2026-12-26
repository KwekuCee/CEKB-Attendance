import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function collectFiles(dir: string, exts = ['.ts', '.tsx']): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('Phase 2: Supabase fallback URL is centralized in src/lib/supabaseConfig.ts only', () => {
  const srcFiles = collectFiles(path.join(ROOT, 'src'));
  const matches = srcFiles
    .filter((file) => fs.readFileSync(file, 'utf8').includes('ufokdhrlmrztksmyrwpq.supabase.co'))
    .map((file) => path.relative(ROOT, file));
  const legacyMatches = srcFiles
    .filter((file) => fs.readFileSync(file, 'utf8').includes('bouwuqpzplazpwuwyphq.supabase.co'))
    .map((file) => path.relative(ROOT, file));

  assert.deepEqual(matches, ['src/lib/supabaseConfig.ts']);
  assert.deepEqual(legacyMatches, []);
});

test('Phase 2: zero native window.alert, window.confirm, or window.prompt calls remain in src/components', () => {
  const compFiles = collectFiles(path.join(ROOT, 'src', 'components'));
  const offenders: string[] = [];

  for (const file of compFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    if (/\bwindow\.(alert|confirm|prompt)\s*\(/.test(codeOnly) || /(^|[^.\w])(alert|confirm)\s*\(/.test(codeOnly)) {
      offenders.push(path.relative(ROOT, file));
    }
  }

  assert.deepEqual(offenders, []);
});

test('Phase 2: unused LoginScreen.tsx and WalkthroughBeacon.tsx are removed and ActionDialog uses shared Button', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src/components/LoginScreen.tsx')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'src/components/WalkthroughBeacon.tsx')), false);

  const dialogSrc = fs.readFileSync(path.join(ROOT, 'src/components/ActionDialog.tsx'), 'utf8');
  assert.match(dialogSrc, /import \{ Button \} from '\.\/Button'/);
  assert.match(dialogSrc, /role="dialog"/);
  assert.match(dialogSrc, /aria-modal="true"/);
});

test('Phase 2: database migration enforces church_id sync, daily unique attendance, and drops service_start_times', () => {
  const migrationPath = path.join(
    ROOT,
    'supabase/migrations/20261020000000_phase2_church_id_fks_and_unique_attendance.sql',
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.match(sql, /ALTER TABLE public\.sms_campaigns\s+ADD COLUMN IF NOT EXISTS church_id/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.sync_church_id_from_name/i);
  assert.match(sql, /idx_attendance_records_unique_daily/i);
  assert.match(sql, /ALTER TABLE public\.churches\s+DROP COLUMN IF EXISTS service_start_times/i);
});

test('Phase 2: Supabase generated types and reference schema are synced with live schema', () => {
  const typesSrc = fs.readFileSync(path.join(ROOT, 'src/integrations/supabase/types.ts'), 'utf8');
  assert.match(typesSrc, /evangelism_records:\s*\{/);
  assert.match(typesSrc, /close_time:\s*string \| null/);
  assert.match(typesSrc, /follow_up_status:\s*string \| null/);
  assert.equal(typesSrc.includes('service_start_times'), false);

  const schemaSrc = fs.readFileSync(path.join(ROOT, 'src/data/supabase_schema.ts'), 'utf8');
  assert.match(schemaSrc, /'evangelism_records'/);
  assert.match(schemaSrc, /idx_attendance_records_unique_daily/);
  assert.match(schemaSrc, /DROP COLUMN IF EXISTS service_start_times/i);
});

test('Phase 2: DeveloperPortal and portal-db are cleanly modularized and handle 23505 attendance conflicts', () => {
  const devModules = [
    'src/components/developer/DeveloperPrimitives.tsx',
    'src/components/developer/DeveloperLoginView.tsx',
    'src/components/developer/DeveloperRevenueSection.tsx',
    'src/components/developer/DeveloperBillingSettingsSection.tsx',
    'src/components/developer/DeveloperAuditHealthSection.tsx',
  ];
  for (const mod of devModules) {
    assert.equal(fs.existsSync(path.join(ROOT, mod)), true, `Missing module ${mod}`);
  }

  const devPortal = fs.readFileSync(path.join(ROOT, 'src/components/DeveloperPortal.tsx'), 'utf8');
  assert.match(devPortal, /from '\.\/developer\/DeveloperPrimitives'/);
  assert.match(devPortal, /from '\.\/developer\/DeveloperLoginView'/);
  assert.match(devPortal, /from '\.\/developer\/DeveloperRevenueSection'/);
  assert.match(devPortal, /from '\.\/developer\/DeveloperBillingSettingsSection'/);
  assert.match(devPortal, /from '\.\/developer\/DeveloperAuditHealthSection'/);

  const portalDbModules = [
    'supabase/functions/portal-db/helpers.ts',
    'supabase/functions/portal-db/evangelism.ts',
    'supabase/functions/portal-db/codes.ts',
  ];
  for (const mod of portalDbModules) {
    assert.equal(fs.existsSync(path.join(ROOT, mod)), true, `Missing edge module ${mod}`);
  }

  const portalDb = fs.readFileSync(path.join(ROOT, 'supabase/functions/portal-db/index.ts'), 'utf8');
  assert.match(portalDb, /from '\.\/helpers\.ts'/);
  assert.match(portalDb, /from '\.\/evangelism\.ts'/);
  assert.match(portalDb, /from '\.\/codes\.ts'/);
  assert.match(portalDb, /idx_attendance_records_unique_daily/);
  assert.match(portalDb, /duplicate:\s*true/);
});
