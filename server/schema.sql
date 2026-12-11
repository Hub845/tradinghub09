CREATE TABLE IF NOT EXISTS auth_users (
    id UUID PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'MEMBER'
        CHECK (role IN ('ADMIN', 'MEMBER')),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
    email_verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ
);

ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS status TEXT;

UPDATE auth_users
SET status = CASE role
    WHEN 'ADMIN' THEN 'APPROVED'
    WHEN 'MEMBER' THEN 'APPROVED'
    WHEN 'SUSPENDED' THEN 'SUSPENDED'
    WHEN 'REJECTED' THEN 'REJECTED'
    ELSE 'PENDING'
END
WHERE status IS NULL;

UPDATE auth_users
SET role = CASE WHEN role = 'ADMIN' THEN 'ADMIN' ELSE 'MEMBER' END
WHERE role NOT IN ('ADMIN', 'MEMBER');

ALTER TABLE auth_users ALTER COLUMN status SET DEFAULT 'PENDING';
ALTER TABLE auth_users ALTER COLUMN status SET NOT NULL;

CREATE TABLE IF NOT EXISTS auth_sessions (
    session_hash CHAR(64) PRIMARY KEY,
    csrf_hash CHAR(64) NOT NULL,
    user_id UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash CHAR(64) PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_tokens_user_purpose_idx ON auth_tokens(user_id, purpose);

CREATE TABLE IF NOT EXISTS auth_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL
);

INSERT INTO auth_settings (setting_key, setting_value)
VALUES ('registration_mode', 'ADMIN_APPROVAL')
ON CONFLICT (setting_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS auth_invites (
    code_hash CHAR(64) PRIMARY KEY,
    created_by UUID REFERENCES auth_users(id) ON DELETE SET NULL,
    max_uses INTEGER NOT NULL CHECK (max_uses > 0),
    used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_events (
    id BIGSERIAL PRIMARY KEY,
    actor_user_id UUID REFERENCES auth_users(id) ON DELETE SET NULL,
    target_user_id UUID,
    event_type TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_events_created_at_idx ON auth_events(created_at DESC);

CREATE TABLE IF NOT EXISTS auth_attempts (
    id BIGSERIAL PRIMARY KEY,
    email_hash CHAR(64) NOT NULL,
    ip_address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_attempts_email_time_idx ON auth_attempts(email_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_attempts_ip_time_idx ON auth_attempts(ip_address, created_at DESC);
