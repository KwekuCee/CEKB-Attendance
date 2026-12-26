const STORAGE_BUCKET_AND_POLICIES_SQL = `
-- ============================================================================
-- STORAGE BUCKET & SERVER-SIDE POLICIES (member-photos)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'member-photos',
    'member-photos',
    FALSE,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic']
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Member photos are readable" ON storage.objects;
DROP POLICY IF EXISTS "Member photos can be uploaded" ON storage.objects;
DROP POLICY IF EXISTS "Member photos can be replaced" ON storage.objects;
DROP POLICY IF EXISTS "Member photos can be removed" ON storage.objects;
DROP POLICY IF EXISTS "Member photos server side only" ON storage.objects;

CREATE POLICY "Member photos server side only"
    ON storage.objects
    FOR ALL
    TO service_role
    USING (bucket_id = 'member-photos')
    WITH CHECK (bucket_id = 'member-photos');
`;

const SERVICE_ROLE_LOCKDOWN_SQL = `

-- Lock every application table to the server-side service role.
DO $$
DECLARE
    table_name TEXT;
    policy_row RECORD;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'members', 'leaders', 'attendance_records', 'absence_records', 'cell_reports', 'churches',
        'church_admin_accounts', 'user_profiles', 'audit_logs', 'announcements',
        'promotion_queue', 'qr_tokens', 'service_types', 'admin_settings',
        'portal_sessions', 'login_otps', 'password_reset_tokens', 'rate_limit_hits',
        'request_rate_limits', 'email_verification_tokens', 'church_report_codes',
        'email_send_log', 'email_send_state',
        'email_unsubscribe_tokens', 'suppressed_emails', 'app_cron_tokens', 'sms_templates',
        'sender_id_requests', 'sender_id_status_history', 'admin_alerts', 'sms_campaigns', 'sms_recipients',
        'church_subscriptions', 'payment_transactions', 'evangelism_records'
    ]
    LOOP
        IF to_regclass(format('public.%I', table_name)) IS NULL THEN
            CONTINUE;
        END IF;

        FOR policy_row IN
            SELECT policyname FROM pg_policies
            WHERE schemaname = 'public' AND tablename = table_name
        LOOP
            EXECUTE format('DROP POLICY %I ON public.%I', policy_row.policyname, table_name);
        END LOOP;

        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
        EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', table_name);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
            'CREATE POLICY "Server side access only" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
            table_name
        );
    END LOOP;
END $$;

DO $$
DECLARE
    function_row RECORD;
BEGIN
    FOR function_row IN
        SELECT p.oid::regprocedure AS signature
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
              'verify_user_login', 'confirm_leader_promotion', 'delete_church_cascade',
              'delete_leader_cascade', 'delete_member_cascade', 'consume_rate_limit',
              'apply_leader_growth_rules', 'rename_church_cascade', 'hash_password_before_write',
              'enqueue_email', 'read_email_batch', 'delete_email', 'move_to_dlq'
          )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', function_row.signature);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', function_row.signature);
    END LOOP;
END $$;

DO $$
BEGIN
    IF to_regclass('public.audit_logs_id_seq') IS NOT NULL THEN
        REVOKE ALL ON SEQUENCE public.audit_logs_id_seq FROM PUBLIC, anon, authenticated;
        GRANT ALL ON SEQUENCE public.audit_logs_id_seq TO service_role;
    END IF;
END $$;
`;

const MNOTIFY_MANAGEMENT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS public.sender_id_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    user_name TEXT,
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name TEXT,
    sender_name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'verified', 'rejected', 'failed')),
    submission_status TEXT NOT NULL DEFAULT 'pending' CHECK (submission_status IN ('pending', 'submitted', 'failed')),
    submission_response JSONB,
    submission_error TEXT,
    submitted_to_mnotify_at TIMESTAMPTZ,
    review_required BOOLEAN NOT NULL DEFAULT FALSE,
    reviewed_by TEXT,
    reviewed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    notification_sent_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.sender_id_requests ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
DROP INDEX IF EXISTS public.sender_id_requests_unique_active_name;
CREATE UNIQUE INDEX sender_id_requests_unique_active_name ON public.sender_id_requests (LOWER(sender_name)) WHERE status <> 'rejected' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS sender_id_requests_owner_created ON public.sender_id_requests (LOWER(user_email), created_at DESC);
CREATE INDEX IF NOT EXISTS sender_id_requests_status_created ON public.sender_id_requests (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sender_id_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id_request_id UUID NOT NULL REFERENCES public.sender_id_requests(id) ON DELETE CASCADE,
    changed_by TEXT NOT NULL,
    from_status TEXT,
    to_status TEXT NOT NULL,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.admin_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id_request_id UUID REFERENCES public.sender_id_requests(id) ON DELETE SET NULL,
    channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms', 'email')),
    recipient TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    provider_campaign_id TEXT,
    error_message TEXT,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_alerts_status_created ON public.admin_alerts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sms_campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    user_name TEXT,
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name TEXT,
    sender_id_request_id UUID NOT NULL REFERENCES public.sender_id_requests(id),
    sender_name TEXT NOT NULL,
    message TEXT NOT NULL,
    recipient_count INTEGER NOT NULL DEFAULT 0,
    pages_per_message INTEGER NOT NULL DEFAULT 1,
    total_pages INTEGER NOT NULL DEFAULT 0,
    unit_rate NUMERIC(12, 6) NOT NULL,
    estimated_cost NUMERIC(12, 6) NOT NULL DEFAULT 0,
    actual_credits NUMERIC(12, 6),
    provider_campaign_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'partial', 'failed')),
    idempotency_key TEXT NOT NULL,
    last_polled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sms_campaigns_church_id ON public.sms_campaigns (church_id);
CREATE UNIQUE INDEX IF NOT EXISTS sms_campaigns_user_idempotency ON public.sms_campaigns (LOWER(user_email), idempotency_key);
CREATE INDEX IF NOT EXISTS sms_campaigns_owner_created ON public.sms_campaigns (LOWER(user_email), created_at DESC);
CREATE INDEX IF NOT EXISTS sms_campaigns_pending ON public.sms_campaigns (created_at) WHERE status IN ('sent', 'partial');

CREATE TABLE IF NOT EXISTS public.sms_recipients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id UUID NOT NULL REFERENCES public.sms_campaigns(id) ON DELETE CASCADE,
    recipient_phone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
    failure_reason TEXT,
    provider_message_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (campaign_id, recipient_phone)
);
CREATE INDEX IF NOT EXISTS sms_recipients_campaign_status ON public.sms_recipients (campaign_id, status);

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES ('mnotify_management', '{"adminPhone":"+233550160237","alertSenderId":"CEKBU DEV","unitRate":null,"lowBalanceThreshold":100}'::jsonb, 'json', true)
ON CONFLICT (setting_key) DO NOTHING;
`;

const MOOLRE_BILLING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS public.church_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name TEXT NOT NULL,
    period TEXT NOT NULL,
    amount NUMERIC(10, 2) NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
    is_test BOOLEAN NOT NULL DEFAULT false,
    paid_at TIMESTAMPTZ,
    payment_reference TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (church_name, period)
);
ALTER TABLE public.church_subscriptions ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS church_subs_name_period ON public.church_subscriptions (LOWER(church_name), period);
CREATE INDEX IF NOT EXISTS church_subs_status ON public.church_subscriptions (status);
CREATE INDEX IF NOT EXISTS idx_church_subscriptions_period_status_test ON public.church_subscriptions (period, status, is_test);

CREATE TABLE IF NOT EXISTS public.payment_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name TEXT NOT NULL,
    period TEXT NOT NULL,
    amount NUMERIC(10, 2) NOT NULL,
    moolre_reference TEXT,
    external_ref TEXT NOT NULL UNIQUE,
    channel TEXT NOT NULL,
    masked_phone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
    payer_email TEXT,
    is_test BOOLEAN NOT NULL DEFAULT true,
    raw_response JSONB,
    session_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS pay_trans_church ON public.payment_transactions (LOWER(church_name), created_at DESC);
CREATE INDEX IF NOT EXISTS pay_trans_external_ref ON public.payment_transactions (external_ref);
CREATE INDEX IF NOT EXISTS pay_trans_status ON public.payment_transactions (status);
CREATE INDEX IF NOT EXISTS pay_trans_is_test ON public.payment_transactions (is_test);

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES ('billing', '{"enabled": false, "monthlyFeeUsd": 50, "monthlyFee": 550, "graceDays": 5, "testMode": true, "exemptChurches": []}'::jsonb, 'json', true)
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES ('branch_goals', '{}'::jsonb, 'json', true)
ON CONFLICT (setting_key) DO NOTHING;
`;

/**
 * COMPLETE POSTGRESQL / SUPABASE DATABASE SCHEMA FOR
 * CHRIST EMBASSY KORLE BU (CEKB GROUP) ATTENDANCE & CHURCH MANAGEMENT PORTAL
 *
 * Instructions:
 * 1. Open your Supabase Dashboard -> SQL Editor -> New Query
 * 2. Paste this entire SQL script and click "Run"
 * 3. Safe to run on both a fresh database and an existing database (idempotent)
 *
 * Mirror file: supabase/full_schema.sql
 */

export const SUPABASE_SQL_SCHEMA = `-- ============================================================================
-- CHRIST EMBASSY KORLE BU (CEKB GROUP) - COMPLETE DATABASE & STORAGE SCHEMA
-- Safe to run on both a fresh database and an existing database (idempotent)
-- Includes: 34 Tables, 4 Enums, Foreign Keys, Indexes, 16 Functions/Triggers,
--           member-photos Storage Bucket + RLS Policy, Service-Role Lockdown,
--           and Default Configuration Seeds.
-- ============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;

DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_net extension skipped: %', SQLERRM;
END $$;

DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pgmq;
    PERFORM pgmq.create('auth_emails');
    PERFORM pgmq.create('transactional_emails');
    PERFORM pgmq.create('auth_emails_dlq');
    PERFORM pgmq.create('transactional_emails_dlq');
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgmq extension/queues skipped: %', SQLERRM;
END $$;

-- 2. CUSTOM ENUM TYPES
DO $$ BEGIN
    CREATE TYPE public.user_role_enum AS ENUM ('Superadmin','Church Pastor','Church Admin','Leader','Usher','Developer','Member');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TYPE public.user_role_enum ADD VALUE IF NOT EXISTS 'Church Pastor';
ALTER TYPE public.user_role_enum ADD VALUE IF NOT EXISTS 'Developer';
ALTER TYPE public.user_role_enum ADD VALUE IF NOT EXISTS 'Member';

DO $$ BEGIN
    CREATE TYPE public.leader_type_enum AS ENUM ('BSCT','Cell Leader','PCF Leader','Church Coordinator');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.promotion_status_enum AS ENUM ('None','Flagged','Confirmed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.member_status_enum AS ENUM ('First Timer','General Member','Alumni');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. CORE MULTI-TENANCY & IDENTITY TABLES
CREATE TABLE IF NOT EXISTS public.churches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL UNIQUE,
    pastor_name VARCHAR(255) NOT NULL DEFAULT 'Pastor in Charge',
    members_count INT NOT NULL DEFAULT 0,
    status VARCHAR(50) NOT NULL DEFAULT 'Healthy',
    zone VARCHAR(100) NOT NULL DEFAULT 'Zone 1 (Korle Bu)',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.churches DROP COLUMN IF EXISTS service_start_times;

CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id UUID UNIQUE,
    username VARCHAR(100) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    role public.user_role_enum NOT NULL DEFAULT 'Church Admin',
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name VARCHAR(255),
    zone VARCHAR(100) DEFAULT 'Zone 1 (Korle Bu)',
    avatar_url TEXT,
    phone VARCHAR(50),
    is_church_admin BOOLEAN DEFAULT FALSE,
    admin_verified BOOLEAN DEFAULT FALSE,
    email_verification_token TEXT,
    email_verification_sent_at TIMESTAMPTZ,
    onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    onboarding_completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.church_admin_accounts (
    id VARCHAR(100) PRIMARY KEY,
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name VARCHAR(255) NOT NULL,
    admin_name VARCHAR(255) NOT NULL,
    admin_email VARCHAR(255) NOT NULL,
    admin_phone VARCHAR(50),
    password VARCHAR(255),
    zone VARCHAR(100) DEFAULT 'Zone 1 (Korle Bu)',
    role VARCHAR(50) DEFAULT 'Church Admin',
    status VARCHAR(50) DEFAULT 'Active',
    joined_date DATE DEFAULT CURRENT_DATE,
    photo_url TEXT,
    admin_verified BOOLEAN NOT NULL DEFAULT FALSE,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_church_admin_email UNIQUE (admin_email)
);
ALTER TABLE public.church_admin_accounts ALTER COLUMN password DROP DEFAULT;

CREATE TABLE IF NOT EXISTS public.portal_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE,
    user_email TEXT,
    user_name TEXT,
    role TEXT NOT NULL,
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.login_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    consumed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. MINISTRY HIERARCHY, MEMBERS, ATTENDANCE & EVANGELISM TABLES
CREATE TABLE IF NOT EXISTS public.leaders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name VARCHAR(255),
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    contact VARCHAR(50),
    dob DATE,
    location VARCHAR(255),
    leader_type public.leader_type_enum NOT NULL DEFAULT 'BSCT',
    cell_or_pcf_name VARCHAR(255),
    parent_leader_id UUID REFERENCES public.leaders(id) ON DELETE SET NULL,
    leader_code VARCHAR(32),
    photo_url TEXT,
    is_appointed BOOLEAN DEFAULT FALSE,
    downstream_count INT NOT NULL DEFAULT 0,
    promotion_status public.promotion_status_enum NOT NULL DEFAULT 'None',
    onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    onboarding_completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.members (
    id VARCHAR(50) PRIMARY KEY,
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name VARCHAR(255) DEFAULT 'GCYC Main',
    full_name VARCHAR(255) NOT NULL,
    gender VARCHAR(20) DEFAULT 'Male',
    email VARCHAR(255),
    phone VARCHAR(50),
    dob DATE,
    role VARCHAR(50) DEFAULT 'Member',
    occupation VARCHAR(100) DEFAULT 'General',
    education_level VARCHAR(100) DEFAULT 'Tertiary',
    location VARCHAR(255) DEFAULT 'Korle Bu',
    marital_status TEXT,
    photo_url TEXT,
    invited_by_leader_id UUID REFERENCES public.leaders(id) ON DELETE SET NULL,
    invited_by_name VARCHAR(255),
    pcf_leader TEXT,
    cell_leader TEXT,
    service_count INT NOT NULL DEFAULT 1,
    foundation_class INT NOT NULL DEFAULT 0,
    status public.member_status_enum NOT NULL DEFAULT 'First Timer',
    join_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.service_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    start_time TEXT,
    late_after_minutes INTEGER NOT NULL DEFAULT 15,
    close_time TEXT,
    is_global BOOLEAN DEFAULT TRUE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_types_global_name
    ON public.service_types (lower(name))
    WHERE is_global = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_types_church_name
    ON public.service_types (church_id, lower(name))
    WHERE is_global = FALSE AND church_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.attendance_records (
    id VARCHAR(100) PRIMARY KEY DEFAULT ('ATT-' || gen_random_uuid()::text),
    member_id VARCHAR(50) REFERENCES public.members(id) ON DELETE CASCADE,
    member_name VARCHAR(255) NOT NULL,
    member_role VARCHAR(50) DEFAULT 'Member',
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name VARCHAR(255),
    service_type VARCHAR(255) NOT NULL,
    service_type_id UUID REFERENCES public.service_types(id) ON DELETE SET NULL,
    leader_name VARCHAR(255) DEFAULT 'Direct / Self',
    pcf_name VARCHAR(255) DEFAULT 'General PCF',
    check_in_method VARCHAR(50) DEFAULT 'QR Scan',
    verified_by VARCHAR(255),
    status VARCHAR(50) DEFAULT 'Confirmed',
    checked_in_time VARCHAR(20),
    attendance_date DATE NOT NULL DEFAULT CURRENT_DATE,
    is_late BOOLEAN NOT NULL DEFAULT FALSE,
    checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.absence_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id TEXT NOT NULL,
    member_name TEXT NOT NULL,
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name TEXT,
    service_type TEXT NOT NULL,
    service_date DATE NOT NULL,
    reason TEXT,
    note TEXT,
    recorded_by TEXT,
    follow_up_status TEXT NOT NULL DEFAULT 'Pending',
    assigned_leader_id TEXT,
    assigned_leader_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (member_id, service_type, service_date)
);

CREATE TABLE IF NOT EXISTS public.promotion_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    leader_id UUID REFERENCES public.leaders(id) ON DELETE CASCADE,
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name VARCHAR(255),
    member_id VARCHAR(64),
    member_name VARCHAR(255),
    current_leader_role public.leader_type_enum NOT NULL DEFAULT 'BSCT',
    target_role public.leader_type_enum NOT NULL,
    reason TEXT NOT NULL,
    requested_by VARCHAR(255),
    status VARCHAR(32) NOT NULL DEFAULT 'Pending',
    flagged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.qr_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id VARCHAR(50) REFERENCES public.members(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    is_used BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.evangelism_records (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    gender TEXT,
    location TEXT,
    date_won TEXT NOT NULL,
    leader_id TEXT,
    leader_name TEXT NOT NULL,
    cell_or_pcf_name TEXT,
    church TEXT NOT NULL,
    church_name TEXT,
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'Soul Won',
    member_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. WEEKLY CELL REPORTS & BRANCH ACCESS CODES
CREATE TABLE IF NOT EXISTS public.cell_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name VARCHAR(255) NOT NULL,
    leader_id UUID REFERENCES public.leaders(id) ON DELETE SET NULL,
    leader_name VARCHAR(255) NOT NULL,
    cell_name VARCHAR(255),
    outreach_centre VARCHAR(255),
    report_date DATE NOT NULL DEFAULT CURRENT_DATE,
    report_grid JSONB NOT NULL DEFAULT '{}'::jsonb,
    evangelism JSONB NOT NULL DEFAULT '{}'::jsonb,
    souls_won_list JSONB NOT NULL DEFAULT '[]'::jsonb,
    cell_attendance JSONB NOT NULL DEFAULT '[]'::jsonb,
    sunday_register JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_attendance INTEGER NOT NULL DEFAULT 0,
    total_first_timers INTEGER NOT NULL DEFAULT 0,
    total_souls_won INTEGER NOT NULL DEFAULT 0,
    total_offering NUMERIC NOT NULL DEFAULT 0,
    submitted_by VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.church_report_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    church_name VARCHAR(255) NOT NULL UNIQUE,
    code_hash TEXT NOT NULL,
    code_hint VARCHAR(100),
    created_by VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. ANNOUNCEMENTS, AUDIT LOGS, SETTINGS & RATE LIMITING
CREATE TABLE IF NOT EXISTS public.announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    sender_name VARCHAR(255),
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    target_audience VARCHAR(100) NOT NULL DEFAULT 'All Members',
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor VARCHAR(255) NOT NULL,
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name VARCHAR(255),
    action TEXT NOT NULL,
    category VARCHAR(100) DEFAULT 'System',
    icon VARCHAR(50) DEFAULT 'info',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.admin_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id VARCHAR(100) DEFAULT 'global',
    setting_key VARCHAR(100) NOT NULL,
    setting_value JSONB NOT NULL,
    setting_type VARCHAR(50) DEFAULT 'json',
    is_global BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_admin_settings_key UNIQUE (setting_key)
);

CREATE TABLE IF NOT EXISTS public.request_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    request_count INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.app_cron_tokens (
    token_hash TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. EMAIL & SMS INFRASTRUCTURE
CREATE TABLE IF NOT EXISTS public.email_send_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id TEXT,
    template_name TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    recipient_phone VARCHAR(50),
    channel VARCHAR(20) NOT NULL DEFAULT 'email',
    subject TEXT,
    body_preview TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'suppressed', 'failed', 'bounced', 'complained', 'dlq')),
    error_message TEXT,
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.email_send_state (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    retry_after_until TIMESTAMPTZ,
    batch_size INTEGER NOT NULL DEFAULT 10,
    send_delay_ms INTEGER NOT NULL DEFAULT 200,
    auth_email_ttl_minutes INTEGER NOT NULL DEFAULT 15,
    transactional_email_ttl_minutes INTEGER NOT NULL DEFAULT 60,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.email_unsubscribe_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.suppressed_emails (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    reason TEXT NOT NULL CHECK (reason IN ('unsubscribe', 'bounce', 'complaint')),
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sms_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL UNIQUE,
    title VARCHAR(200) NOT NULL,
    category VARCHAR(50) NOT NULL DEFAULT 'General',
    content TEXT NOT NULL,
    variables JSONB NOT NULL DEFAULT '["{name}", "{church}"]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. INDEXES
CREATE INDEX IF NOT EXISTS idx_churches_status ON public.churches(status);
CREATE INDEX IF NOT EXISTS idx_user_profiles_username ON public.user_profiles(username);
CREATE INDEX IF NOT EXISTS idx_user_profiles_church_id ON public.user_profiles(church_id);
CREATE INDEX IF NOT EXISTS idx_user_profiles_admin_verified ON public.user_profiles(admin_verified);
CREATE INDEX IF NOT EXISTS idx_user_profiles_role_verified ON public.user_profiles(role, admin_verified);
CREATE INDEX IF NOT EXISTS idx_church_admin_accounts_church_id ON public.church_admin_accounts(church_id);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_expires_at ON public.portal_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_login_otps_email_created ON public.login_otps(LOWER(email), created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_email ON public.password_reset_tokens(email);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_hash ON public.email_verification_tokens(token_hash);
CREATE INDEX IF NOT EXISTS request_rate_limits_updated_at_idx ON public.request_rate_limits(updated_at);
CREATE INDEX IF NOT EXISTS idx_leaders_church_id ON public.leaders(church_id);
CREATE INDEX IF NOT EXISTS idx_leaders_parent_id ON public.leaders(parent_leader_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leaders_leader_code ON public.leaders(leader_code) WHERE leader_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_members_church_id ON public.members(church_id);
CREATE INDEX IF NOT EXISTS idx_members_phone ON public.members(phone);
CREATE INDEX IF NOT EXISTS idx_members_invited_by ON public.members(invited_by_leader_id);
CREATE INDEX IF NOT EXISTS idx_members_invited_by_name ON public.members(invited_by_name);
CREATE INDEX IF NOT EXISTS idx_members_church_invited_leader ON public.members(church_id, invited_by_leader_id);
CREATE INDEX IF NOT EXISTS idx_service_types_church_id ON public.service_types(church_id);
CREATE INDEX IF NOT EXISTS idx_attendance_church_id ON public.attendance_records(church_id);
CREATE INDEX IF NOT EXISTS idx_attendance_member_id ON public.attendance_records(member_id);
CREATE INDEX IF NOT EXISTS idx_attendance_checked_in_at ON public.attendance_records(checked_in_at);
CREATE INDEX IF NOT EXISTS idx_attendance_records_date_service ON public.attendance_records(attendance_date, service_type);
CREATE INDEX IF NOT EXISTS idx_attendance_records_church_date ON public.attendance_records(church_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_records_leader_name ON public.attendance_records(leader_name);
CREATE INDEX IF NOT EXISTS idx_attendance_records_pcf_name ON public.attendance_records(pcf_name);

WITH ranked AS (
    SELECT ctid, ROW_NUMBER() OVER (PARTITION BY member_id, attendance_date, LOWER(TRIM(service_type)) ORDER BY checked_in_at ASC, id ASC) AS rn
    FROM public.attendance_records
    WHERE member_id IS NOT NULL
)
DELETE FROM public.attendance_records WHERE ctid IN (SELECT ctid FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_records_unique_daily
    ON public.attendance_records (member_id, attendance_date, LOWER(TRIM(service_type)))
    WHERE member_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_absence_records_church_id ON public.absence_records(church_id);
CREATE INDEX IF NOT EXISTS idx_absence_records_status ON public.absence_records(church_name, service_date, follow_up_status);
CREATE INDEX IF NOT EXISTS idx_promotion_queue_leader_id ON public.promotion_queue(leader_id);
CREATE INDEX IF NOT EXISTS idx_qr_tokens_member_id ON public.qr_tokens(member_id);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church ON public.evangelism_records(church);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church_name ON public.evangelism_records(church_name);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church_id ON public.evangelism_records(church_id);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_leader_id ON public.evangelism_records(leader_id);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_status ON public.evangelism_records(status);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_date_won ON public.evangelism_records(date_won);
CREATE INDEX IF NOT EXISTS idx_cell_reports_church ON public.cell_reports(LOWER(church_name));
CREATE INDEX IF NOT EXISTS idx_cell_reports_church_id ON public.cell_reports(church_id);
CREATE INDEX IF NOT EXISTS idx_cell_reports_date ON public.cell_reports(report_date DESC);
CREATE INDEX IF NOT EXISTS idx_church_report_codes_church_id ON public.church_report_codes(church_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON public.audit_logs(category);
CREATE INDEX IF NOT EXISTS idx_email_send_log_created ON public.email_send_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_send_log_recipient ON public.email_send_log(recipient_email);
CREATE INDEX IF NOT EXISTS idx_email_send_log_message ON public.email_send_log(message_id);
CREATE INDEX IF NOT EXISTS idx_email_send_log_channel ON public.email_send_log(channel);
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_send_log_message_sent_unique ON public.email_send_log(message_id) WHERE status = 'sent';
CREATE INDEX IF NOT EXISTS idx_suppressed_emails_email ON public.suppressed_emails(email);
CREATE INDEX IF NOT EXISTS idx_unsubscribe_tokens_token ON public.email_unsubscribe_tokens(token);
CREATE INDEX IF NOT EXISTS idx_sms_templates_category ON public.sms_templates(category);
CREATE INDEX IF NOT EXISTS idx_sms_templates_active ON public.sms_templates(is_active);

-- 9. FUNCTIONS & TRIGGERS
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$;

CREATE OR REPLACE FUNCTION public.hash_password_before_write()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
    IF TG_TABLE_NAME = 'user_profiles' THEN
        IF NEW.password_hash IS NOT NULL AND NEW.password_hash <> '' AND NEW.password_hash NOT LIKE '$2%' THEN
            NEW.password_hash := extensions.crypt(NEW.password_hash, extensions.gen_salt('bf', 10));
        END IF;
    ELSIF TG_TABLE_NAME = 'church_admin_accounts' THEN
        IF NEW.password IS NOT NULL AND NEW.password <> '' AND NEW.password NOT LIKE '$2%' THEN
            NEW.password := extensions.crypt(NEW.password, extensions.gen_salt('bf', 10));
        END IF;
    END IF;
    RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_hash_user_profile_password ON public.user_profiles;
CREATE TRIGGER trg_hash_user_profile_password BEFORE INSERT OR UPDATE OF password_hash ON public.user_profiles
    FOR EACH ROW EXECUTE FUNCTION public.hash_password_before_write();

DROP TRIGGER IF EXISTS trg_hash_church_admin_password ON public.church_admin_accounts;
CREATE TRIGGER trg_hash_church_admin_password BEFORE INSERT OR UPDATE OF password ON public.church_admin_accounts
    FOR EACH ROW EXECUTE FUNCTION public.hash_password_before_write();

CREATE OR REPLACE FUNCTION public.sync_church_id_from_name()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_church_id UUID;
BEGIN
    IF NEW.church_id IS NULL AND NEW.church_name IS NOT NULL AND TRIM(NEW.church_name) <> '' THEN
        SELECT id INTO v_church_id FROM public.churches WHERE LOWER(TRIM(name)) = LOWER(TRIM(NEW.church_name)) LIMIT 1;
        NEW.church_id := v_church_id;
    END IF;
    RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.sync_evangelism_church_columns()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_church_id UUID;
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
        SELECT id INTO v_church_id FROM public.churches WHERE LOWER(TRIM(name)) = LOWER(TRIM(COALESCE(NEW.church_name, NEW.church))) LIMIT 1;
        NEW.church_id := v_church_id;
    END IF;
    RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_sync_evangelism_church_columns ON public.evangelism_records;
CREATE TRIGGER trg_sync_evangelism_church_columns BEFORE INSERT OR UPDATE ON public.evangelism_records
    FOR EACH ROW EXECUTE FUNCTION public.sync_evangelism_church_columns();

CREATE OR REPLACE FUNCTION public.trigger_attendance_check_in_update()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    UPDATE public.members
    SET service_count = service_count + 1,
        status = CASE WHEN status = 'First Timer' AND service_count + 1 >= 2 THEN 'General Member'::public.member_status_enum ELSE status END
    WHERE id = NEW.member_id;

    INSERT INTO public.audit_logs (actor, church_id, church_name, action, category, icon)
    VALUES (COALESCE(NEW.verified_by, 'System'), NEW.church_id, NEW.church_name,
        'Verified attendance check-in for ' || NEW.member_name || ' (' || COALESCE(NEW.member_id, 'n/a') || ')', 'Check-in', 'qr_code');
    RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_attendance_check_in ON public.attendance_records;
CREATE TRIGGER trg_attendance_check_in AFTER INSERT ON public.attendance_records
    FOR EACH ROW EXECUTE FUNCTION public.trigger_attendance_check_in_update();

CREATE OR REPLACE FUNCTION public.handle_church_deletion_safety()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    DELETE FROM public.attendance_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.absence_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.evangelism_records WHERE church_id = OLD.id OR church ILIKE OLD.name OR church_name ILIKE OLD.name;
    DELETE FROM public.cell_reports WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_report_codes WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.promotion_queue WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_subscriptions WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.payment_transactions WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
        DELETE FROM public.sms_campaigns WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    END IF;
    DELETE FROM public.announcements WHERE church_id = OLD.id;
    UPDATE public.audit_logs SET church_id = NULL WHERE church_id = OLD.id;
    UPDATE public.members SET invited_by_leader_id = NULL WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    UPDATE public.leaders SET parent_leader_id = NULL WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.qr_tokens WHERE member_id IN (SELECT id FROM public.members WHERE church_id = OLD.id OR church_name ILIKE OLD.name);
    DELETE FROM public.members WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.leaders WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_admin_accounts WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.user_profiles WHERE (church_id = OLD.id OR church_name ILIKE OLD.name) AND role NOT IN ('Superadmin', 'Developer');
    DELETE FROM public.service_types WHERE is_global = FALSE AND church_id = OLD.id;
    DELETE FROM public.portal_sessions WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    RETURN OLD;
END; $$;

DROP TRIGGER IF EXISTS trg_church_deletion_safety ON public.churches;
CREATE TRIGGER trg_church_deletion_safety BEFORE DELETE ON public.churches
    FOR EACH ROW EXECUTE FUNCTION public.handle_church_deletion_safety();

CREATE OR REPLACE FUNCTION public.rename_church_cascade(p_old_name TEXT, p_new_name TEXT, p_church_id UUID DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_billing JSONB; v_goals JSONB; v_new_exempt JSONB; v_old_goal JSONB; v_key TEXT;
BEGIN
    IF p_old_name IS NULL OR p_new_name IS NULL OR LOWER(TRIM(p_old_name)) = LOWER(TRIM(p_new_name)) THEN RETURN; END IF;
    UPDATE public.members SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.leaders SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.attendance_records SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.absence_records SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.evangelism_records SET church = p_new_name, church_name = p_new_name WHERE church ILIKE p_old_name OR church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.cell_reports SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.church_report_codes SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.church_admin_accounts SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.user_profiles SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.church_subscriptions SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.payment_transactions SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.promotion_queue SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    UPDATE public.portal_sessions SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
        UPDATE public.sms_campaigns SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    END IF;
    IF to_regclass('public.sender_id_requests') IS NOT NULL THEN
        UPDATE public.sender_id_requests SET church_name = p_new_name WHERE church_name ILIKE p_old_name OR (p_church_id IS NOT NULL AND church_id = p_church_id);
    END IF;
    SELECT setting_value INTO v_billing FROM public.admin_settings WHERE setting_key = 'billing' LIMIT 1;
    IF v_billing IS NOT NULL AND jsonb_typeof(v_billing->'exemptChurches') = 'array' THEN
        SELECT COALESCE(jsonb_agg(CASE WHEN LOWER(elem) = LOWER(p_old_name) THEN to_jsonb(p_new_name) ELSE to_jsonb(elem) END), '[]'::jsonb)
        INTO v_new_exempt FROM jsonb_array_elements_text(v_billing->'exemptChurches') AS elem;
        UPDATE public.admin_settings SET setting_value = jsonb_set(v_billing, '{exemptChurches}', v_new_exempt, true), updated_at = NOW() WHERE setting_key = 'billing';
    END IF;
    SELECT setting_value INTO v_goals FROM public.admin_settings WHERE setting_key = 'branch_goals' LIMIT 1;
    IF v_goals IS NOT NULL AND jsonb_typeof(v_goals) = 'object' THEN
        FOR v_key IN SELECT jsonb_object_keys(v_goals) LOOP
            IF LOWER(v_key) = LOWER(p_old_name) THEN
                v_old_goal := v_goals->v_key;
                v_goals := (v_goals - v_key) || jsonb_build_object(p_new_name, v_old_goal);
            END IF;
        END LOOP;
        UPDATE public.admin_settings SET setting_value = v_goals, updated_at = NOW() WHERE setting_key = 'branch_goals';
    END IF;
END; $$;

CREATE OR REPLACE FUNCTION public.apply_leader_growth_rules()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE public.leaders l
    SET downstream_count = (SELECT count(*) FROM public.members m WHERE m.invited_by_leader_id = l.id)
                         + (SELECT count(*) FROM public.leaders c WHERE c.parent_leader_id = l.id)
    WHERE l.downstream_count IS DISTINCT FROM (SELECT count(*) FROM public.members m WHERE m.invited_by_leader_id = l.id)
                                            + (SELECT count(*) FROM public.leaders c WHERE c.parent_leader_id = l.id);
END; $$;

CREATE OR REPLACE FUNCTION public.confirm_leader_promotion(p_promotion_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_leader UUID; v_target public.leader_type_enum; v_name VARCHAR(255); v_church UUID;
BEGIN
    SELECT leader_id, target_role, church_id INTO v_leader, v_target, v_church FROM public.promotion_queue WHERE id = p_promotion_id;
    IF v_leader IS NULL THEN RETURN FALSE; END IF;
    UPDATE public.leaders SET leader_type = v_target, promotion_status = 'Confirmed' WHERE id = v_leader RETURNING full_name INTO v_name;
    DELETE FROM public.promotion_queue WHERE id = p_promotion_id;
    INSERT INTO public.audit_logs (actor, church_id, action, category, icon)
    VALUES ('Group Pastor', v_church, 'Confirmed promotion for ' || COALESCE(v_name, 'leader') || ' to ' || v_target, 'Leader', 'verified');
    RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION public.delete_member_cascade(p_member_id VARCHAR)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name VARCHAR(255); v_church UUID;
BEGIN
    SELECT full_name, church_id INTO v_name, v_church FROM public.members WHERE id = p_member_id;
    IF v_name IS NULL THEN RETURN FALSE; END IF;
    DELETE FROM public.qr_tokens WHERE member_id = p_member_id;
    DELETE FROM public.attendance_records WHERE member_id = p_member_id;
    DELETE FROM public.absence_records WHERE member_id = p_member_id;
    DELETE FROM public.members WHERE id = p_member_id;
    INSERT INTO public.audit_logs (actor, church_id, action, category, icon)
    VALUES ('Admin/System', v_church, 'Deleted member record: ' || v_name || ' (' || p_member_id || ')', 'Member', 'delete_forever');
    RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION public.delete_leader_cascade(p_leader_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name VARCHAR(255); v_church UUID; v_parent UUID;
BEGIN
    SELECT full_name, church_id, parent_leader_id INTO v_name, v_church, v_parent FROM public.leaders WHERE id = p_leader_id;
    IF v_name IS NULL THEN RETURN FALSE; END IF;
    UPDATE public.leaders SET parent_leader_id = v_parent WHERE parent_leader_id = p_leader_id;
    UPDATE public.members SET invited_by_leader_id = v_parent WHERE invited_by_leader_id = p_leader_id;
    DELETE FROM public.promotion_queue WHERE leader_id = p_leader_id;
    DELETE FROM public.leaders WHERE id = p_leader_id;
    INSERT INTO public.audit_logs (actor, church_id, action, category, icon)
    VALUES ('Admin/System', v_church, 'Deleted leader: ' || v_name || ' and reassigned downstream structure.', 'Leader', 'person_remove');
    RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION public.delete_church_cascade(p_church_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name VARCHAR(255);
BEGIN
    SELECT name INTO v_name FROM public.churches WHERE id = p_church_id;
    IF v_name IS NULL THEN RETURN FALSE; END IF;
    DELETE FROM public.churches WHERE id = p_church_id;
    INSERT INTO public.audit_logs (actor, action, category, icon)
    VALUES ('Group Pastor', 'Deleted church branch: ' || v_name || ' and all related branch records.', 'System', 'domain_disabled');
    RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION public.verify_user_login(
    p_identifier TEXT, p_password TEXT, p_role TEXT DEFAULT NULL, p_church_name TEXT DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_user RECORD;
BEGIN
    SELECT id, username, email, password_hash, full_name, role::text AS role, church_name, zone, phone,
           COALESCE(admin_verified, FALSE) AS verified
    INTO v_user FROM public.user_profiles
    WHERE LOWER(email) = LOWER(TRIM(p_identifier)) OR LOWER(username) = LOWER(TRIM(p_identifier)) LIMIT 1;

    IF NOT FOUND THEN
        SELECT gen_random_uuid() AS id, admin_email AS username, admin_email AS email, password AS password_hash,
               admin_name AS full_name, COALESCE(NULLIF(role, ''), 'Church Admin')::text AS role,
               church_name, zone, admin_phone AS phone, COALESCE(admin_verified, FALSE) AS verified
        INTO v_user FROM public.church_admin_accounts
        WHERE LOWER(admin_email) = LOWER(TRIM(p_identifier)) OR LOWER(admin_name) = LOWER(TRIM(p_identifier)) LIMIT 1;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('success', false, 'error', 'Account not found in the database. Please verify your email or username.');
        END IF;
    END IF;

    IF p_role = 'Superadmin' AND v_user.role <> 'Superadmin' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Access Denied: This account is not provisioned with Superadmin (Group Pastor) privileges.');
    END IF;

    IF v_user.password_hash IS NULL OR v_user.password_hash NOT LIKE '$2%' OR v_user.password_hash <> extensions.crypt(p_password, v_user.password_hash) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Incorrect password entered. Please check your credentials.');
    END IF;

    IF v_user.role <> 'Superadmin' AND v_user.verified = FALSE THEN
        RETURN jsonb_build_object('success', false, 'error', 'email_unverified', 'email', v_user.email);
    END IF;

    RETURN jsonb_build_object('success', true, 'user', jsonb_build_object(
        'id', v_user.id, 'name', v_user.full_name, 'email', v_user.email, 'phone', v_user.phone,
        'role', v_user.role,
        'church', COALESCE(v_user.church_name, CASE WHEN v_user.role = 'Superadmin' THEN 'GCYC Group HQ' ELSE 'GCYC 1' END),
        'zone', COALESCE(v_user.zone, 'Zone 1 (Korle Bu)')
    ));
END; $$;

CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_bucket_key TEXT, p_max_requests INTEGER, p_window_seconds INTEGER)
RETURNS TABLE(allowed BOOLEAN, retry_after_seconds INTEGER) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_now TIMESTAMPTZ := clock_timestamp(); v_row public.request_rate_limits%ROWTYPE;
BEGIN
    IF p_bucket_key IS NULL OR length(p_bucket_key) < 8 OR length(p_bucket_key) > 200 OR p_max_requests < 1 OR p_window_seconds < 1 THEN
        RETURN QUERY SELECT false, GREATEST(p_window_seconds, 1); RETURN;
    END IF;
    INSERT INTO public.request_rate_limits AS limits (bucket_key, window_started_at, request_count, updated_at)
    VALUES (p_bucket_key, v_now, 1, v_now)
    ON CONFLICT (bucket_key) DO UPDATE
    SET window_started_at = CASE WHEN limits.window_started_at <= v_now - make_interval(secs => p_window_seconds) THEN v_now ELSE limits.window_started_at END,
        request_count = CASE WHEN limits.window_started_at <= v_now - make_interval(secs => p_window_seconds) THEN 1 ELSE limits.request_count + 1 END,
        updated_at = v_now
    RETURNING * INTO v_row;
    RETURN QUERY SELECT v_row.request_count <= p_max_requests,
        CASE WHEN v_row.request_count <= p_max_requests THEN 0 ELSE GREATEST(1, ceil(extract(epoch FROM (v_row.window_started_at + make_interval(secs => p_window_seconds) - v_now)))::integer) END;
END; $$;

CREATE OR REPLACE FUNCTION public.enqueue_email(queue_name TEXT, payload JSONB)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pgmq AS $$
BEGIN RETURN pgmq.send(queue_name, payload);
EXCEPTION WHEN undefined_table THEN PERFORM pgmq.create(queue_name); RETURN pgmq.send(queue_name, payload); END; $$;

CREATE OR REPLACE FUNCTION public.read_email_batch(queue_name TEXT, batch_size INT, vt INT)
RETURNS TABLE(msg_id BIGINT, read_ct INT, message JSONB) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pgmq AS $$
BEGIN RETURN QUERY SELECT r.msg_id, r.read_ct, r.message FROM pgmq.read(queue_name, vt, batch_size) r;
EXCEPTION WHEN undefined_table THEN PERFORM pgmq.create(queue_name); RETURN; END; $$;

CREATE OR REPLACE FUNCTION public.delete_email(queue_name TEXT, message_id BIGINT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pgmq AS $$
BEGIN RETURN pgmq.delete(queue_name, message_id);
EXCEPTION WHEN undefined_table THEN RETURN FALSE; END; $$;

CREATE OR REPLACE FUNCTION public.move_to_dlq(source_queue TEXT, dlq_name TEXT, message_id BIGINT, payload JSONB)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pgmq AS $$
DECLARE new_id BIGINT;
BEGIN
    SELECT pgmq.send(dlq_name, payload) INTO new_id;
    PERFORM pgmq.delete(source_queue, message_id);
    RETURN new_id;
EXCEPTION WHEN undefined_table THEN
    BEGIN PERFORM pgmq.create(dlq_name); EXCEPTION WHEN OTHERS THEN NULL; END;
    SELECT pgmq.send(dlq_name, payload) INTO new_id;
    BEGIN PERFORM pgmq.delete(source_queue, message_id); EXCEPTION WHEN undefined_table THEN NULL; END;
    RETURN new_id;
END; $$;

-- Attach updated_at and church_id sync triggers
DO $$
DECLARE tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'churches', 'user_profiles', 'leaders', 'members', 'service_types', 'admin_settings',
        'absence_records', 'cell_reports', 'church_report_codes', 'evangelism_records',
        'sms_templates', 'email_send_state'
    ] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', tbl, tbl);
        EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()', tbl, tbl);
    END LOOP;

    FOREACH tbl IN ARRAY ARRAY[
        'members', 'leaders', 'attendance_records', 'absence_records', 'cell_reports',
        'church_report_codes', 'church_admin_accounts', 'user_profiles', 'promotion_queue', 'portal_sessions'
    ] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_sync_church_id_%I ON public.%I', tbl, tbl);
        EXECUTE format('CREATE TRIGGER trg_sync_church_id_%I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.sync_church_id_from_name()', tbl, tbl);
    END LOOP;
END $$;

-- 10. DEFAULT CONFIGURATION SEEDS
INSERT INTO public.email_send_state (id) VALUES (1) ON CONFLICT DO NOTHING;

INSERT INTO public.service_types (name, description, start_time, late_after_minutes, is_global, is_active) VALUES
    ('Sunday Service', 'Main Sunday Worship & Communion Service', '08:00', 15, TRUE, TRUE),
    ('Midweek Service', 'Wednesday Teaching & Bible Study Service', '18:00', 15, TRUE, TRUE),
    ('Special Service', 'Praise Night, All-Night Vigils, and Special Programs', NULL, 15, TRUE, TRUE)
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.sms_templates (name, title, category, content, variables, is_active) VALUES
    ('welcome_verification', 'Welcome & Activation SMS', 'Onboarding', 'Welcome to CEKB! Your account has been approved. Use code {code} or login at {link}', '["{name}", "{code}", "{link}"]'::jsonb, TRUE),
    ('checkin_confirmation', 'Check-in Confirmation', 'Attendance', 'Dear {name}, thank you for worshipping with us at {church} today! Grace be multiplied to you.', '["{name}", "{church}"]'::jsonb, TRUE),
    ('absence_followup', 'Absentee Follow-up SMS', 'Pastoral', 'Dear {name}, we missed your fellowship today at {church}! We are praying with you this week.', '["{name}", "{church}"]'::jsonb, TRUE),
    ('cell_meeting_reminder', 'Cell Meeting Reminder', 'Fellowship', 'Hi {name}, our Cell fellowship meets this week. Come expectant for a supernatural time!', '["{name}", "{church}", "{time}"]'::jsonb, TRUE),
    ('birthday_blessings', 'Birthday Blessings SMS', 'Celebration', 'Happy Birthday {name}! CEKB family rejoices with you today. Walk in supernatural abundance!', '["{name}", "{church}"]'::jsonb, TRUE)
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global) VALUES (
    'platform_config',
    '{"platformName":"CEKB Group","tagline":"Every presence counts.","supportEmail":"support@gcycattendance.online","senderName":"CE Korle Bu","primaryColor":"#000f22","maintenance":false,"maintenanceMessage":"We are making improvements. Please check back shortly.","announcementBanner":"","allowRegistrations":true,"allowLeaderSignup":true,"allowSelfRegistration":true,"allowSelfCheckin":true,"allowCellReports":true,"allowUsherAccounts":true,"sessionHours":12,"requireGroupOtp":true,"maxChurches":100,"plan":"Free","birthdayEmails":true,"weeklySummary":true,"reportReminders":true,"welcomeEmails":true,"timezone":"Africa/Accra","currency":"GHS","auditRetentionDays":365}'::jsonb,
    'json', TRUE
) ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value || COALESCE(public.admin_settings.setting_value, '{}'::jsonb), is_global = TRUE, updated_at = NOW();

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global) VALUES (
    'feature_matrix',
    '{"Superadmin":{"group_overview":true,"church_admins_directory":true,"leaders":true,"hierarchy":true,"leader_registration":true,"members":true,"attendance":true,"cell_reports":true,"analytics":true,"scanner":true,"export":true,"support":true},"Church Pastor":{"group_overview":false,"church_admins_directory":false,"leaders":true,"hierarchy":true,"leader_registration":true,"members":true,"attendance":true,"cell_reports":true,"analytics":true,"scanner":true,"export":true,"support":true},"Church Admin":{"group_overview":false,"church_admins_directory":false,"leaders":true,"hierarchy":false,"leader_registration":true,"members":true,"attendance":true,"cell_reports":true,"analytics":true,"scanner":true,"export":true,"support":true},"Leader":{"group_overview":false,"church_admins_directory":false,"leaders":false,"hierarchy":false,"leader_registration":false,"members":false,"attendance":true,"cell_reports":false,"analytics":false,"scanner":false,"export":false,"support":false},"Usher":{"group_overview":false,"church_admins_directory":false,"leaders":false,"hierarchy":false,"leader_registration":false,"members":false,"attendance":true,"cell_reports":false,"analytics":false,"scanner":true,"export":false,"support":false}}'::jsonb,
    'json', TRUE
) ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global) VALUES (
    'sms_config',
    '{"provider":"mNotify BMS","senderId":"CE KORLE BU","apiKey":"","apiSecret":"","enabled":false,"autoSendRegistration":false,"autoSendCheckin":false,"defaultCountryCode":"+233","lowCreditThreshold":50}'::jsonb,
    'json', TRUE
) ON CONFLICT (setting_key) DO NOTHING;
` + MNOTIFY_MANAGEMENT_SCHEMA_SQL + MOOLRE_BILLING_SCHEMA_SQL + `
DO $$
DECLARE tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['sender_id_requests', 'church_subscriptions', 'payment_transactions'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', tbl, tbl);
        EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()', tbl, tbl);
    END LOOP;
    FOREACH tbl IN ARRAY ARRAY['sms_campaigns', 'sender_id_requests', 'church_subscriptions', 'payment_transactions'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_sync_church_id_%I ON public.%I', tbl, tbl);
        EXECUTE format('CREATE TRIGGER trg_sync_church_id_%I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.sync_church_id_from_name()', tbl, tbl);
    END LOOP;
END $$;
` + STORAGE_BUCKET_AND_POLICIES_SQL + SERVICE_ROLE_LOCKDOWN_SQL;

export const SUPABASE_UPDATE_SQL = `-- ============================================================================
-- CEKB RECENT UPDATES SQL SCRIPT (RUN THIS IN YOUR SUPABASE SQL EDITOR)
-- Includes: Complete Church Cascade Delete, Rename Cascade, Storage Bucket,
--           Evangelism, Moolre Billing, SMS Management, Daily Unique Attendance
-- Safe and idempotent to run on an existing database!
-- ============================================================================

ALTER TABLE public.churches DROP COLUMN IF EXISTS service_start_times;

-- 1. Complete Church Cascade Deletion Trigger
CREATE OR REPLACE FUNCTION public.handle_church_deletion_safety()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    DELETE FROM public.attendance_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.absence_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.evangelism_records WHERE church_id = OLD.id OR church ILIKE OLD.name OR church_name ILIKE OLD.name;
    DELETE FROM public.cell_reports WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_report_codes WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.promotion_queue WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_subscriptions WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.payment_transactions WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    IF to_regclass('public.sms_campaigns') IS NOT NULL THEN
        DELETE FROM public.sms_campaigns WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    END IF;
    DELETE FROM public.announcements WHERE church_id = OLD.id;
    UPDATE public.audit_logs SET church_id = NULL WHERE church_id = OLD.id;
    UPDATE public.members SET invited_by_leader_id = NULL WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    UPDATE public.leaders SET parent_leader_id = NULL WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.qr_tokens WHERE member_id IN (SELECT id FROM public.members WHERE church_id = OLD.id OR church_name ILIKE OLD.name);
    DELETE FROM public.members WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.leaders WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_admin_accounts WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.user_profiles WHERE (church_id = OLD.id OR church_name ILIKE OLD.name) AND role NOT IN ('Superadmin', 'Developer');
    DELETE FROM public.service_types WHERE is_global = FALSE AND church_id = OLD.id;
    DELETE FROM public.portal_sessions WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    RETURN OLD;
END; $$;

DROP TRIGGER IF EXISTS trg_church_deletion_safety ON public.churches;
CREATE TRIGGER trg_church_deletion_safety
BEFORE DELETE ON public.churches
FOR EACH ROW EXECUTE FUNCTION public.handle_church_deletion_safety();

CREATE INDEX IF NOT EXISTS idx_churches_status ON public.churches(status);

-- 2. Service Timing, Follow-Up, and Daily Attendance Uniqueness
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

CREATE INDEX IF NOT EXISTS idx_absence_records_status ON public.absence_records (church_name, service_date, follow_up_status);

WITH ranked AS (
    SELECT ctid, ROW_NUMBER() OVER (PARTITION BY member_id, attendance_date, LOWER(TRIM(service_type)) ORDER BY checked_in_at ASC, id ASC) AS rn
    FROM public.attendance_records
    WHERE member_id IS NOT NULL
)
DELETE FROM public.attendance_records WHERE ctid IN (SELECT ctid FROM ranked WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_records_unique_daily
    ON public.attendance_records (member_id, attendance_date, LOWER(TRIM(service_type)))
    WHERE member_id IS NOT NULL;

-- 3. SMS Templates Table & Seed Templates
CREATE TABLE IF NOT EXISTS public.sms_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL UNIQUE,
    title VARCHAR(200) NOT NULL,
    category VARCHAR(50) NOT NULL DEFAULT 'General',
    content TEXT NOT NULL,
    variables JSONB NOT NULL DEFAULT '["{name}", "{church}"]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sms_templates_category ON public.sms_templates(category);
CREATE INDEX IF NOT EXISTS idx_sms_templates_active ON public.sms_templates(is_active);

INSERT INTO public.sms_templates (name, title, category, content, variables, is_active)
VALUES
    ('welcome_verification', 'Welcome & Activation SMS', 'Onboarding', 'Welcome to CEKB! Your account has been approved. Use code {code} or login at {link}', '["{name}", "{code}", "{link}"]'::jsonb, true),
    ('checkin_confirmation', 'Check-in Confirmation', 'Attendance', 'Dear {name}, thank you for worshipping with us at {church} today! Grace be multiplied to you.', '["{name}", "{church}"]'::jsonb, true),
    ('absence_followup', 'Absentee Follow-up SMS', 'Pastoral', 'Dear {name}, we missed your fellowship today at {church}! We are praying with you this week.', '["{name}", "{church}"]'::jsonb, true),
    ('cell_meeting_reminder', 'Cell Meeting Reminder', 'Fellowship', 'Hi {name}, our Cell fellowship meets this week. Come expectant for a supernatural time!', '["{name}", "{church}", "{time}"]'::jsonb, true),
    ('birthday_blessings', 'Birthday Blessings SMS', 'Celebration', 'Happy Birthday {name}! CEKB family rejoices with you today. Walk in supernatural abundance!', '["{name}", "{church}"]'::jsonb, true)
ON CONFLICT (name) DO NOTHING;

-- 4. Email & SMS Telemetry Columns
ALTER TABLE public.email_send_log
    ADD COLUMN IF NOT EXISTS channel VARCHAR(20) NOT NULL DEFAULT 'email',
    ADD COLUMN IF NOT EXISTS recipient_phone VARCHAR(50),
    ADD COLUMN IF NOT EXISTS subject TEXT,
    ADD COLUMN IF NOT EXISTS body_preview TEXT;

CREATE INDEX IF NOT EXISTS idx_email_send_log_channel ON public.email_send_log(channel);

-- 5. SMS Gateway Config Seed in admin_settings
INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES (
    'sms_config',
    '{"provider":"mNotify BMS","senderId":"CE KORLE BU","apiKey":"","apiSecret":"","enabled":false,"autoSendRegistration":false,"autoSendCheckin":false,"defaultCountryCode":"+233","lowCreditThreshold":50}'::jsonb,
    'json',
    true
)
ON CONFLICT (setting_key) DO NOTHING;

-- 6. User Profiles Index for Pending Registrations
CREATE INDEX IF NOT EXISTS idx_user_profiles_admin_verified ON public.user_profiles(admin_verified);
CREATE INDEX IF NOT EXISTS idx_user_profiles_role_verified ON public.user_profiles(role, admin_verified);

-- 7. Foreign Key Cascades & Indexes for Church Deletion Safety
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'cell_reports_church_id_fkey' AND table_name = 'cell_reports') THEN
        ALTER TABLE public.cell_reports DROP CONSTRAINT cell_reports_church_id_fkey;
    END IF;
    ALTER TABLE public.cell_reports ADD CONSTRAINT cell_reports_church_id_fkey FOREIGN KEY (church_id) REFERENCES public.churches(id) ON DELETE CASCADE;

    IF EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE constraint_name = 'church_report_codes_church_id_fkey' AND table_name = 'church_report_codes') THEN
        ALTER TABLE public.church_report_codes DROP CONSTRAINT church_report_codes_church_id_fkey;
    END IF;
    ALTER TABLE public.church_report_codes ADD CONSTRAINT church_report_codes_church_id_fkey FOREIGN KEY (church_id) REFERENCES public.churches(id) ON DELETE CASCADE;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_attendance_records_church_id ON public.attendance_records(church_id);
CREATE INDEX IF NOT EXISTS idx_absence_records_church_id ON public.absence_records(church_id);
CREATE INDEX IF NOT EXISTS idx_cell_reports_church_id ON public.cell_reports(church_id);
CREATE INDEX IF NOT EXISTS idx_church_report_codes_church_id ON public.church_report_codes(church_id);
CREATE INDEX IF NOT EXISTS idx_members_church_id ON public.members(church_id);
CREATE INDEX IF NOT EXISTS idx_leaders_church_id ON public.leaders(church_id);
CREATE INDEX IF NOT EXISTS idx_user_profiles_church_id ON public.user_profiles(church_id);
CREATE INDEX IF NOT EXISTS idx_church_admin_accounts_church_id ON public.church_admin_accounts(church_id);

-- 8. Evangelism & Soulwinning Records Table
CREATE TABLE IF NOT EXISTS public.evangelism_records (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    gender TEXT,
    location TEXT,
    date_won TEXT NOT NULL,
    leader_id TEXT,
    leader_name TEXT NOT NULL,
    cell_or_pcf_name TEXT,
    church TEXT NOT NULL,
    church_name TEXT,
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'Soul Won',
    member_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.evangelism_records ADD COLUMN IF NOT EXISTS church_name TEXT;
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church ON public.evangelism_records(church);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church_name ON public.evangelism_records(church_name);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_church_id ON public.evangelism_records(church_id);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_leader_id ON public.evangelism_records(leader_id);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_status ON public.evangelism_records(status);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_date_won ON public.evangelism_records(date_won);
` + MNOTIFY_MANAGEMENT_SCHEMA_SQL + MOOLRE_BILLING_SCHEMA_SQL + STORAGE_BUCKET_AND_POLICIES_SQL + SERVICE_ROLE_LOCKDOWN_SQL;
