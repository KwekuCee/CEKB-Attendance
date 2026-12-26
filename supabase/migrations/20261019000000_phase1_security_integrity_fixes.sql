-- ============================================================================
-- Phase 1 Security & Data Integrity Migration
-- 1. Normalize evangelism_records (`church_name` + `church` sync, `church_id`
--    backfill) and lock down RLS to `service_role` only.
-- 2. Add `is_test` to `church_subscriptions` to cleanly partition real vs demo
--    subscription revenue and paid-branch counts.
-- 3. Expand `handle_church_deletion_safety()` to cascade all church-linked
--    records (`evangelism_records`, `church_subscriptions`, `payment_transactions`,
--    `sms_campaigns`) and clean `admin_settings` references.
-- 4. Add atomic `rename_church_cascade` RPC updating all linked tables and
--    `admin_settings` (`billing.exemptChurches`, `branch_goals`).
-- ============================================================================

-- 1. Evangelism records: add church_name, backfill, keep synced, harden RLS
ALTER TABLE public.evangelism_records
  ADD COLUMN IF NOT EXISTS church_name TEXT;

UPDATE public.evangelism_records
SET church_name = church
WHERE church_name IS NULL AND church IS NOT NULL;

UPDATE public.evangelism_records er
SET church_id = c.id
FROM public.churches c
WHERE er.church_id IS NULL
  AND LOWER(c.name) = LOWER(COALESCE(er.church_name, er.church));

CREATE INDEX IF NOT EXISTS idx_evangelism_records_church_name
  ON public.evangelism_records (church_name);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church_id
  ON public.evangelism_records (church_id);

CREATE OR REPLACE FUNCTION public.sync_evangelism_church_columns()
RETURNS TRIGGER AS $$
DECLARE
  v_church_id UUID;
BEGIN
  IF NEW.church_name IS NOT NULL AND (NEW.church IS NULL OR TRIM(NEW.church) = '') THEN
    NEW.church := NEW.church_name;
  ELSIF NEW.church IS NOT NULL AND (NEW.church_name IS NULL OR TRIM(NEW.church_name) = '') THEN
    NEW.church_name := NEW.church;
  ELSIF TG_OP = 'UPDATE' AND NEW.church_name IS DISTINCT FROM OLD.church_name THEN
    NEW.church := NEW.church_name;
  ELSIF TG_OP = 'UPDATE' AND NEW.church IS DISTINCT FROM OLD.church THEN
    NEW.church_name := NEW.church;
  END IF;

  IF NEW.church_id IS NULL AND COALESCE(NEW.church_name, NEW.church) IS NOT NULL THEN
    SELECT id INTO v_church_id
    FROM public.churches
    WHERE LOWER(name) = LOWER(COALESCE(NEW.church_name, NEW.church))
    LIMIT 1;
    NEW.church_id := v_church_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_evangelism_church_columns ON public.evangelism_records;
CREATE TRIGGER trg_sync_evangelism_church_columns
  BEFORE INSERT OR UPDATE ON public.evangelism_records
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_evangelism_church_columns();

-- Drop wide-open anon/authenticated policies and enforce server-side only access
ALTER TABLE public.evangelism_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anon and auth read on evangelism_records" ON public.evangelism_records;
DROP POLICY IF EXISTS "Allow anon and auth insert on evangelism_records" ON public.evangelism_records;
DROP POLICY IF EXISTS "Allow anon and auth update on evangelism_records" ON public.evangelism_records;
DROP POLICY IF EXISTS "Allow anon and auth delete on evangelism_records" ON public.evangelism_records;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'evangelism_records'
      AND policyname = 'Server side access only'
  ) THEN
    CREATE POLICY "Server side access only"
      ON public.evangelism_records
      FOR ALL TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

-- 2. Church subscriptions: partition demo/test vs live subscriptions
ALTER TABLE public.church_subscriptions
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.church_subscriptions cs
SET is_test = pt.is_test
FROM public.payment_transactions pt
WHERE cs.payment_reference IS NOT NULL
  AND pt.external_ref = cs.payment_reference;

CREATE INDEX IF NOT EXISTS idx_church_subscriptions_period_status_test
  ON public.church_subscriptions (period, status, is_test);

-- 3. Complete church deletion cascade trigger
CREATE OR REPLACE FUNCTION public.handle_church_deletion_safety()
RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM public.attendance_records
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.absence_records
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.evangelism_records
  WHERE church_id = OLD.id OR church ILIKE OLD.name OR church_name ILIKE OLD.name;

  DELETE FROM public.cell_reports
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.church_report_codes
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.promotion_queue
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.church_subscriptions
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.payment_transactions
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
    DELETE FROM public.sms_campaigns
    WHERE church_name ILIKE OLD.name;
  END IF;

  DELETE FROM public.announcements WHERE church_id = OLD.id;
  UPDATE public.audit_logs SET church_id = NULL WHERE church_id = OLD.id;

  UPDATE public.members
  SET invited_by_leader_id = NULL
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  UPDATE public.leaders
  SET parent_leader_id = NULL
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.qr_tokens
  WHERE member_id IN (
    SELECT id FROM public.members
    WHERE church_id = OLD.id OR church_name ILIKE OLD.name
  );

  DELETE FROM public.members
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.leaders
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.church_admin_accounts
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  DELETE FROM public.user_profiles
  WHERE (church_id = OLD.id OR church_name ILIKE OLD.name)
    AND role NOT IN ('Superadmin', 'Developer');

  DELETE FROM public.service_types
  WHERE is_global = FALSE AND church_id = OLD.id;

  DELETE FROM public.portal_sessions
  WHERE church_id = OLD.id OR church_name ILIKE OLD.name;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

-- 4. Atomic church rename cascade across all tables + admin_settings
CREATE OR REPLACE FUNCTION public.rename_church_cascade(
  p_old_name TEXT,
  p_new_name TEXT,
  p_church_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_billing JSONB;
  v_goals JSONB;
  v_new_exempt JSONB;
  v_old_goal JSONB;
  v_key TEXT;
BEGIN
  IF p_old_name IS NULL OR p_new_name IS NULL OR LOWER(TRIM(p_old_name)) = LOWER(TRIM(p_new_name)) THEN
    RETURN;
  END IF;

  UPDATE public.members SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.leaders SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.attendance_records SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.absence_records SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.evangelism_records SET church = p_new_name, church_name = p_new_name
    WHERE church ILIKE p_old_name OR church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.cell_reports SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.church_report_codes SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.church_admin_accounts SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.user_profiles SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.church_subscriptions SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.payment_transactions SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.promotion_queue SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
  UPDATE public.portal_sessions SET church_name = p_new_name
    WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);

  IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
    UPDATE public.sms_campaigns SET church_name = p_new_name
      WHERE church_name ILIKE p_old_name;
  END IF;

  -- Update admin_settings.billing.exemptChurches if the old church name was exempt
  SELECT setting_value INTO v_billing
  FROM public.admin_settings
  WHERE setting_key = 'billing'
  LIMIT 1;

  IF v_billing IS NOT NULL AND jsonb_typeof(v_billing->'exemptChurches') = 'array' THEN
    SELECT COALESCE(
      jsonb_agg(
        CASE WHEN LOWER(elem) = LOWER(p_old_name) THEN to_jsonb(p_new_name) ELSE to_jsonb(elem) END
      ),
      '[]'::jsonb
    )
    INTO v_new_exempt
    FROM jsonb_array_elements_text(v_billing->'exemptChurches') AS elem;

    UPDATE public.admin_settings
    SET setting_value = jsonb_set(v_billing, '{exemptChurches}', v_new_exempt, true),
        updated_at = NOW()
    WHERE setting_key = 'billing';
  END IF;

  -- Update admin_settings.branch_goals key if present
  SELECT setting_value INTO v_goals
  FROM public.admin_settings
  WHERE setting_key = 'branch_goals'
  LIMIT 1;

  IF v_goals IS NOT NULL AND jsonb_typeof(v_goals) = 'object' THEN
    FOR v_key IN SELECT jsonb_object_keys(v_goals) LOOP
      IF LOWER(v_key) = LOWER(p_old_name) THEN
        v_old_goal := v_goals->v_key;
        v_goals := (v_goals - v_key) || jsonb_build_object(p_new_name, v_old_goal);
      END IF;
    END LOOP;

    UPDATE public.admin_settings
    SET setting_value = v_goals,
        updated_at = NOW()
    WHERE setting_key = 'branch_goals';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rename_church_cascade(TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rename_church_cascade(TEXT, TEXT, UUID) TO service_role;
