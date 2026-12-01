CREATE TABLE gs_rental_calendar_links(token_hash text PRIMARY KEY,owner_id text NOT NULL,connection_id text NOT NULL,session_id text NOT NULL,jid text NOT NULL,expires_at timestamptz NOT NULL,used_at timestamptz);
CREATE INDEX gs_rental_calendar_expiry ON gs_rental_calendar_links(expires_at);
