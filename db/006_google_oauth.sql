CREATE TABLE gs_google_oauth_pending(state_hash text PRIMARY KEY, owner_id text NOT NULL, verifier text NOT NULL, expires_at timestamptz NOT NULL);
CREATE INDEX gs_google_oauth_expiry ON gs_google_oauth_pending(expires_at);
