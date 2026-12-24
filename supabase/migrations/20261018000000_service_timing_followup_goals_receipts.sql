-- Service timing windows, leader follow-up tracking, and branch goals support

ALTER TABLE public.service_types
  ADD COLUMN IF NOT EXISTS start_time TEXT,
  ADD COLUMN IF NOT EXISTS late_after_minutes INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS close_time TEXT;

ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS is_late BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.absence_records
  ADD COLUMN IF NOT EXISTS follow_up_status TEXT NOT NULL DEFAULT 'Pending',
  ADD COLUMN IF NOT EXISTS assigned_leader_id TEXT,
  ADD COLUMN IF NOT EXISTS assigned_leader_name TEXT;

CREATE INDEX IF NOT EXISTS idx_absence_records_status
  ON public.absence_records (church_name, service_date, follow_up_status);

UPDATE public.service_types
SET start_time = '08:00', late_after_minutes = COALESCE(late_after_minutes, 15)
WHERE LOWER(name) = 'sunday service' AND start_time IS NULL;

UPDATE public.service_types
SET start_time = '18:00', late_after_minutes = COALESCE(late_after_minutes, 15)
WHERE LOWER(name) = 'midweek service' AND start_time IS NULL;
