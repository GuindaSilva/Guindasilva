CREATE TABLE gs_login_sessions(token_hash text PRIMARY KEY, owner_id text NOT NULL, name text NOT NULL, email text NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX gs_login_sessions_expiry ON gs_login_sessions(expires_at);
