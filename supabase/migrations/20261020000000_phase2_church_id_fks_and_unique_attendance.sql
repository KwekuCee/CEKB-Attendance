-- ============================================================================
-- Phase 2 Architecture & Schema Reliability Migration
-- 1. Standardize church_id foreign keys and auto-sync church_id from church_name
--    across core branch-scoped tables.
-- 2. Add database-level unique index on daily attendance check-ins
--    (member_id, attendance_date, LOWER(TRIM(service_type))) after safely
--    deduplicating any pre-existing duplicate rows.
-- 3. Drop unused legacy churches.service_start_times column (superseded by
--    service_types.start_time and service_types.late_after_minutes).
-- ============================================================================

-- 1. Ensure sms_campaigns has church_id FK
DO $$
BEGIN
  IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
    ALTER TABLE public.sms_campaigns
      ADD COLUMN IF NOT EXISTS church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_sms_campaigns_church_id ON public.sms_campaigns(church_id);
  END IF;
END $$;

-- 2. Backfill church_id across all branch-scoped tables where null
UPDATE public.members m
SET church_id = c.id
FROM public.churches c
WHERE m.church_id IS NULL AND m.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(m.church_name));

UPDATE public.leaders l
SET church_id = c.id
FROM public.churches c
WHERE l.church_id IS NULL AND l.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(l.church_name));

UPDATE public.attendance_records a
SET church_id = c.id
FROM public.churches c
WHERE a.church_id IS NULL AND a.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(a.church_name));

UPDATE public.absence_records ab
SET church_id = c.id
FROM public.churches c
WHERE ab.church_id IS NULL AND ab.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(ab.church_name));

UPDATE public.cell_reports cr
SET church_id = c.id
FROM public.churches c
WHERE cr.church_id IS NULL AND cr.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(cr.church_name));

UPDATE public.church_report_codes rc
SET church_id = c.id
FROM public.churches c
WHERE rc.church_id IS NULL AND rc.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(rc.church_name));

UPDATE public.church_admin_accounts ca
SET church_id = c.id
FROM public.churches c
WHERE ca.church_id IS NULL AND ca.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(ca.church_name));

UPDATE public.user_profiles up
SET church_id = c.id
FROM public.churches c
WHERE up.church_id IS NULL AND up.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(up.church_name));

UPDATE public.church_subscriptions cs
SET church_id = c.id
FROM public.churches c
WHERE cs.church_id IS NULL AND cs.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(cs.church_name));

UPDATE public.payment_transactions pt
SET church_id = c.id
FROM public.churches c
WHERE pt.church_id IS NULL AND pt.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(pt.church_name));

UPDATE public.promotion_queue pq
SET church_id = c.id
FROM public.churches c
WHERE pq.church_id IS NULL AND pq.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(pq.church_name));

UPDATE public.portal_sessions ps
SET church_id = c.id
FROM public.churches c
WHERE ps.church_id IS NULL AND ps.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(ps.church_name));

DO $$
BEGIN
  IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
    UPDATE public.sms_campaigns sc
    SET church_id = c.id
    FROM public.churches c
    WHERE sc.church_id IS NULL AND sc.church_name IS NOT NULL AND LOWER(TRIM(c.name)) = LOWER(TRIM(sc.church_name));
  END IF;
END $$;

-- 3. Auto-populate church_id from church_name on insert/update
CREATE OR REPLACE FUNCTION public.sync_church_id_from_name()
RETURNS TRIGGER AS $$
DECLARE
  v_church_id UUID;
BEGIN
  IF NEW.church_id IS NULL AND NEW.church_name IS NOT NULL AND TRIM(NEW.church_name) <> '' THEN
    SELECT id INTO v_church_id
    FROM public.churches
    WHERE LOWER(TRIM(name)) = LOWER(TRIM(NEW.church_name))
    LIMIT 1;
    NEW.church_id := v_church_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'members',
    'leaders',
    'attendance_records',
    'absence_records',
    'cell_reports',
    'church_subscriptions',
    'payment_transactions'
  ] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_sync_church_id_%I ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE TRIGGER trg_sync_church_id_%I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.sync_church_id_from_name()',
        tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- 4. Deduplicate existing same-day check-ins and enforce unique daily attendance
WITH ranked AS (
  SELECT
    ctid,
    ROW_NUMBER() OVER (
      PARTITION BY member_id, attendance_date, LOWER(TRIM(service_type))
      ORDER BY checked_in_at ASC, id ASC
    ) AS rn
  FROM public.attendance_records
  WHERE member_id IS NOT NULL
)
DELETE FROM public.attendance_records
WHERE ctid IN (SELECT ctid FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_records_unique_daily
  ON public.attendance_records (member_id, attendance_date, LOWER(TRIM(service_type)))
  WHERE member_id IS NOT NULL;

-- 5. Drop unused legacy service_start_times JSONB column on churches
ALTER TABLE public.churches
  DROP COLUMN IF EXISTS service_start_times;
