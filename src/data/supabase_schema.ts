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
              'apply_leader_growth_rules'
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
    church_id UUID,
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
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS church_subs_name_period ON public.church_subscriptions (LOWER(church_name), period);
CREATE INDEX IF NOT EXISTS church_subs_status ON public.church_subscriptions (status);

CREATE TABLE IF NOT EXISTS public.payment_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID,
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
CREATE INDEX IF NOT EXISTS pay_trans_church ON public.payment_transactions (LOWER(church_name), created_at DESC);
CREATE INDEX IF NOT EXISTS pay_trans_external_ref ON public.payment_transactions (external_ref);
CREATE INDEX IF NOT EXISTS pay_trans_status ON public.payment_transactions (status);
CREATE INDEX IF NOT EXISTS pay_trans_is_test ON public.payment_transactions (is_test);

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES ('billing', '{"enabled": false, "monthlyFeeUsd": 50, "monthlyFee": 550, "graceDays": 5, "testMode": true, "exemptChurches": []}'::jsonb, 'json', true)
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
 */

export const SUPABASE_SQL_SCHEMA = `-- ============================================================================
-- CHRIST EMBASSY KORLE BU (CEKB GROUP) - COMPLETE DATABASE SCHEMA & UPDATE SQL
-- Safe to run on both a fresh database and an existing database (idempotent)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;

-- 1. ENUM TYPES & ROLE EXTENSIONS
DO $$ BEGIN
    CREATE TYPE public.user_role_enum AS ENUM ('Superadmin','Church Pastor','Church Admin','Leader','Usher','Developer','Member');
EXCEPTION WHEN duplicate_object THEN null; END $$;

ALTER TYPE public.user_role_enum ADD VALUE IF NOT EXISTS 'Church Pastor';
ALTER TYPE public.user_role_enum ADD VALUE IF NOT EXISTS 'Developer';
ALTER TYPE public.user_role_enum ADD VALUE IF NOT EXISTS 'Member';

DO $$ BEGIN
    CREATE TYPE public.leader_type_enum AS ENUM ('BSCT','Cell Leader','PCF Leader','Church Coordinator');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
    CREATE TYPE public.promotion_status_enum AS ENUM ('None','Flagged','Confirmed');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
    CREATE TYPE public.member_status_enum AS ENUM ('First Timer','General Member','Alumni');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 2. CHURCHES (MULTI-TENANCY ROOT)
CREATE TABLE IF NOT EXISTS public.churches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL UNIQUE,
    pastor_name VARCHAR(255) NOT NULL DEFAULT 'Pastor in Charge',
    members_count INT NOT NULL DEFAULT 0,
    status VARCHAR(50) NOT NULL DEFAULT 'Active',
    zone VARCHAR(100) NOT NULL DEFAULT 'Zone 1 (Korle Bu)',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.churches DROP COLUMN IF EXISTS service_start_times;

-- 3. USER PROFILES
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id UUID UNIQUE,
    username VARCHAR(100) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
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
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS user_profiles_role_check;
ALTER TABLE public.user_profiles
    ADD COLUMN IF NOT EXISTS email_verification_token TEXT,
    ADD COLUMN IF NOT EXISTS email_verification_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;

-- 4. CHURCH ADMIN ACCOUNTS DIRECTORY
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
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    email_verification_token TEXT,
    email_verification_sent_at TIMESTAMPTZ,
    joined_date DATE DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_church_admin_email UNIQUE (admin_email)
);

-- 5. LEADERS HIERARCHY TREE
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
    is_appointed BOOLEAN DEFAULT FALSE,
    downstream_count INT NOT NULL DEFAULT 0,
    promotion_status public.promotion_status_enum NOT NULL DEFAULT 'None',
    marital_status TEXT,
    department TEXT,
    gender TEXT,
    password_hash TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. MEMBERS DIRECTORY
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
    invited_by_leader_id UUID REFERENCES public.leaders(id) ON DELETE SET NULL,
    invited_by_name VARCHAR(255),
    pcf_leader TEXT,
    cell_leader TEXT,
    bsct_leader TEXT,
    marital_status TEXT,
    photo_url TEXT,
    service_count INT NOT NULL DEFAULT 1,
    foundation_class INT NOT NULL DEFAULT 0,
    status public.member_status_enum NOT NULL DEFAULT 'First Timer',
    join_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. SERVICE TYPES
CREATE TABLE IF NOT EXISTS public.service_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    start_time TEXT,
    close_time TEXT,
    late_after_minutes INTEGER NOT NULL DEFAULT 15,
    is_global BOOLEAN DEFAULT TRUE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_service_types_name UNIQUE (name)
);

-- 8. ATTENDANCE RECORDS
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

ALTER TABLE public.attendance_records
    ADD COLUMN IF NOT EXISTS is_late BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_records_unique_daily
    ON public.attendance_records (member_id, attendance_date, LOWER(TRIM(service_type)))
    WHERE member_id IS NOT NULL;

-- 9. ABSENCE RECORDS
CREATE TABLE IF NOT EXISTS public.absence_records (
    id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    member_id TEXT NOT NULL,
    member_name TEXT NOT NULL,
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name TEXT,
    service_type TEXT NOT NULL,
    service_date DATE NOT NULL,
    reason TEXT,
    note TEXT,
    follow_up_status TEXT DEFAULT 'Pending',
    assigned_leader_id UUID REFERENCES public.leaders(id) ON DELETE SET NULL,
    assigned_leader_name TEXT,
    recorded_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (member_id, service_type, service_date)
);

-- 10. WEEKLY CELL REPORTS
CREATE TABLE IF NOT EXISTS public.cell_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    church_id UUID REFERENCES public.churches(id) ON DELETE SET NULL,
    church_name TEXT NOT NULL,
    leader_id UUID REFERENCES public.leaders(id) ON DELETE SET NULL,
    leader_name TEXT NOT NULL,
    leader_role TEXT NOT NULL,
    cell_name TEXT NOT NULL,
    meeting_date DATE NOT NULL DEFAULT CURRENT_DATE,
    meeting_type TEXT NOT NULL,
    total_cell_members INT NOT NULL DEFAULT 0,
    cell_attendance INT NOT NULL DEFAULT 0,
    sunday_attendance INT NOT NULL DEFAULT 0,
    first_timers INT NOT NULL DEFAULT 0,
    new_converts INT NOT NULL DEFAULT 0,
    offering NUMERIC(12,2) DEFAULT 0,
    souls_won INT NOT NULL DEFAULT 0,
    outreaches_held INT NOT NULL DEFAULT 0,
    attendee_names TEXT,
    testimonies TEXT,
    challenges TEXT,
    notes TEXT,
    submitted_by_phone TEXT,
    submitted_by_email TEXT
);

-- 11. ANNOUNCEMENTS, AUDIT LOGS & ADMIN SETTINGS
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

ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_category_check;
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON public.audit_logs(category);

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

-- 12. QR TOKENS, PORTAL SESSIONS, LOGIN OTPS & PASSWORD RESET TOKENS
CREATE TABLE IF NOT EXISTS public.qr_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id VARCHAR(50) REFERENCES public.members(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    is_used BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.portal_sessions (
    token TEXT PRIMARY KEY,
    email TEXT,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    church TEXT,
    leader_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '12 hours')
);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_expires ON public.portal_sessions(expires_at);

CREATE TABLE IF NOT EXISTS public.login_otps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    consumed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_otps_email_created ON public.login_otps(lower(email), created_at DESC);

CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. RATE LIMITING & EMAIL TELEMETRY
CREATE TABLE IF NOT EXISTS public.rate_limit_hits (
    id BIGSERIAL PRIMARY KEY,
    bucket TEXT NOT NULL,
    subject TEXT NOT NULL,
    hit_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket_subject_time
    ON public.rate_limit_hits(bucket, subject, hit_at DESC);

CREATE TABLE IF NOT EXISTS public.email_send_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id TEXT,
    template_name TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    status TEXT NOT NULL,
    error_message TEXT,
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_send_log_created_at ON public.email_send_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_send_log_status ON public.email_send_log(status);

CREATE TABLE IF NOT EXISTS public.suppressed_emails (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    reason TEXT NOT NULL,
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.app_cron_tokens (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id = TRUE),
    token TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. SEED / MERGE DEVELOPER PLATFORM SETTINGS & FEATURE MATRIX
INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES (
    'platform_config',
    '{
        "platformName": "CEKB Group",
        "tagline": "Every presence counts.",
        "supportEmail": "support@gcycattendance.online",
        "senderName": "CE Korle Bu",
        "primaryColor": "#000f22",
        "maintenance": false,
        "maintenanceMessage": "We are making improvements. Please check back shortly.",
        "announcementBanner": "",
        "allowRegistrations": true,
        "allowLeaderSignup": true,
        "allowSelfRegistration": true,
        "allowSelfCheckin": true,
        "allowCellReports": true,
        "allowUsherAccounts": true,
        "sessionHours": 12,
        "requireGroupOtp": true,
        "maxChurches": 100,
        "plan": "Free",
        "birthdayEmails": true,
        "weeklySummary": true,
        "reportReminders": true,
        "welcomeEmails": true,
        "timezone": "Africa/Accra",
        "currency": "GHS",
        "auditRetentionDays": 365
    }'::jsonb,
    'json',
    true
)
ON CONFLICT (setting_key) DO UPDATE
SET setting_value = (
    EXCLUDED.setting_value || COALESCE(public.admin_settings.setting_value, '{}'::jsonb)
),
is_global = true,
updated_at = NOW();

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES (
    'feature_matrix',
    '{
        "Superadmin": {"group_overview":true,"church_admins_directory":true,"leaders":true,"hierarchy":true,"leader_registration":true,"members":true,"attendance":true,"cell_reports":true,"analytics":true,"scanner":true,"export":true,"support":true},
        "Church Pastor": {"group_overview":false,"church_admins_directory":false,"leaders":true,"hierarchy":true,"leader_registration":true,"members":true,"attendance":true,"cell_reports":true,"analytics":true,"scanner":true,"export":true,"support":true},
        "Church Admin": {"group_overview":false,"church_admins_directory":false,"leaders":true,"hierarchy":false,"leader_registration":true,"members":true,"attendance":true,"cell_reports":true,"analytics":true,"scanner":true,"export":true,"support":true},
        "Leader": {"group_overview":false,"church_admins_directory":false,"leaders":false,"hierarchy":false,"leader_registration":false,"members":false,"attendance":true,"cell_reports":false,"analytics":false,"scanner":false,"export":false,"support":false},
        "Usher": {"group_overview":false,"church_admins_directory":false,"leaders":false,"hierarchy":false,"leader_registration":false,"members":false,"attendance":true,"cell_reports":false,"analytics":false,"scanner":true,"export":false,"support":false}
    }'::jsonb,
    'json',
    true
)
ON CONFLICT (setting_key) DO NOTHING;

-- 15. SMS TEMPLATES & GATEWAY CONFIGURATION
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

INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES (
    'sms_config',
    '{
        "provider": "Hubtel",
        "senderId": "CE KORLE BU",
        "apiKey": "",
        "apiSecret": "",
        "enabled": false,
        "autoSendRegistration": false,
        "autoSendCheckin": false,
        "defaultCountryCode": "+233",
        "lowCreditThreshold": 50
    }'::jsonb,
    'json',
    true
)
ON CONFLICT (setting_key) DO NOTHING;

-- 16. CHURCH COMPLETE CASCADE DELETION TRIGGER
CREATE OR REPLACE FUNCTION public.handle_church_deletion_safety()
RETURNS TRIGGER AS $$
BEGIN
    DELETE FROM public.attendance_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.absence_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.cell_reports WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_report_codes WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.promotion_queue WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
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
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_church_deletion_safety ON public.churches;
CREATE TRIGGER trg_church_deletion_safety
BEFORE DELETE ON public.churches
FOR EACH ROW EXECUTE FUNCTION public.handle_church_deletion_safety();

CREATE INDEX IF NOT EXISTS idx_churches_status ON public.churches(status);
` + MNOTIFY_MANAGEMENT_SCHEMA_SQL + MOOLRE_BILLING_SCHEMA_SQL + SERVICE_ROLE_LOCKDOWN_SQL;

export const SUPABASE_UPDATE_SQL = `-- ============================================================================
-- CEKB RECENT UPDATES SQL SCRIPT (RUN THIS IN YOUR SUPABASE SQL EDITOR)
-- Includes: Complete Church Cascade Delete, SMS Gateway, SMS Templates, Indexes
-- Safe and idempotent to run on an existing database!
-- ============================================================================

-- 1. Complete Church Cascade Deletion Trigger
CREATE OR REPLACE FUNCTION public.handle_church_deletion_safety()
RETURNS TRIGGER AS $$
BEGIN
    DELETE FROM public.attendance_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.absence_records WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.cell_reports WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.church_report_codes WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
    DELETE FROM public.promotion_queue WHERE church_id = OLD.id OR church_name ILIKE OLD.name;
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
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_church_deletion_safety ON public.churches;
CREATE TRIGGER trg_church_deletion_safety
BEFORE DELETE ON public.churches
FOR EACH ROW EXECUTE FUNCTION public.handle_church_deletion_safety();

CREATE INDEX IF NOT EXISTS idx_churches_status ON public.churches(status);

-- 2. SMS Templates Table & Seed Templates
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

-- 3. Email & SMS Telemetry Columns
ALTER TABLE public.email_send_log
    ADD COLUMN IF NOT EXISTS channel VARCHAR(20) NOT NULL DEFAULT 'email',
    ADD COLUMN IF NOT EXISTS recipient_phone VARCHAR(50),
    ADD COLUMN IF NOT EXISTS subject TEXT,
    ADD COLUMN IF NOT EXISTS body_preview TEXT;

CREATE INDEX IF NOT EXISTS idx_email_send_log_channel ON public.email_send_log(channel);

-- 4. SMS Gateway Config Seed in admin_settings
INSERT INTO public.admin_settings (setting_key, setting_value, setting_type, is_global)
VALUES (
    'sms_config',
    '{
        "provider": "Hubtel",
        "senderId": "CE KORLE BU",
        "apiKey": "",
        "apiSecret": "",
        "enabled": false,
        "autoSendRegistration": false,
        "autoSendCheckin": false,
        "defaultCountryCode": "+233",
        "lowCreditThreshold": 50
    }'::jsonb,
    'json',
    true
)
ON CONFLICT (setting_key) DO NOTHING;

-- 5. User Profiles Index for Pending Registrations
CREATE INDEX IF NOT EXISTS idx_user_profiles_admin_verified ON public.user_profiles(admin_verified);
CREATE INDEX IF NOT EXISTS idx_user_profiles_role_verified ON public.user_profiles(role, admin_verified);

-- 6. Foreign Key Cascades & Indexes for Church Deletion Safety
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'cell_reports_church_id_fkey' 
          AND table_name = 'cell_reports'
    ) THEN
        ALTER TABLE public.cell_reports DROP CONSTRAINT cell_reports_church_id_fkey;
    END IF;
    
    ALTER TABLE public.cell_reports
        ADD CONSTRAINT cell_reports_church_id_fkey
        FOREIGN KEY (church_id) REFERENCES public.churches(id) ON DELETE CASCADE;

    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'church_report_codes_church_id_fkey' 
          AND table_name = 'church_report_codes'
    ) THEN
        ALTER TABLE public.church_report_codes DROP CONSTRAINT church_report_codes_church_id_fkey;
    END IF;

    ALTER TABLE public.church_report_codes
        ADD CONSTRAINT church_report_codes_church_id_fkey
        FOREIGN KEY (church_id) REFERENCES public.churches(id) ON DELETE CASCADE;
EXCEPTION
    WHEN OTHERS THEN
        NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_attendance_records_church_id ON public.attendance_records(church_id);
CREATE INDEX IF NOT EXISTS idx_absence_records_church_id ON public.absence_records(church_id);
CREATE INDEX IF NOT EXISTS idx_cell_reports_church_id ON public.cell_reports(church_id);
CREATE INDEX IF NOT EXISTS idx_church_report_codes_church_id ON public.church_report_codes(church_id);
CREATE INDEX IF NOT EXISTS idx_members_church_id ON public.members(church_id);
CREATE INDEX IF NOT EXISTS idx_leaders_church_id ON public.leaders(church_id);
CREATE INDEX IF NOT EXISTS idx_user_profiles_church_id ON public.user_profiles(church_id);
CREATE INDEX IF NOT EXISTS idx_church_admin_accounts_church_id ON public.church_admin_accounts(church_id);

-- 16. EVANGELISM & SOULWINNING RECORDS TABLE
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
    church_id UUID REFERENCES public.churches(id) ON DELETE CASCADE,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'Soul Won',
    member_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evangelism_records_church ON public.evangelism_records(church);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_leader_id ON public.evangelism_records(leader_id);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_status ON public.evangelism_records(status);
CREATE INDEX IF NOT EXISTS idx_evangelism_records_date_won ON public.evangelism_records(date_won);
` + MNOTIFY_MANAGEMENT_SCHEMA_SQL + MOOLRE_BILLING_SCHEMA_SQL + SERVICE_ROLE_LOCKDOWN_SQL;
