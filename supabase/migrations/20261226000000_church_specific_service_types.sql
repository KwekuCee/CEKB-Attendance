-- Allow each church to add its own custom programs / service types without
-- colliding with other churches' custom program names.
-- Global default service types stay unique among global rows.

ALTER TABLE public.service_types
  DROP CONSTRAINT IF EXISTS uq_service_types_name;

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_types_global_name
  ON public.service_types (lower(name))
  WHERE is_global = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_types_church_name
  ON public.service_types (church_id, lower(name))
  WHERE is_global = FALSE AND church_id IS NOT NULL;
