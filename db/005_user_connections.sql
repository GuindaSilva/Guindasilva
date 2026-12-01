CREATE TABLE gs_users(id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL, password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gs_connections(id text PRIMARY KEY, owner_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('whatsapp','email')), name text NOT NULL, sender_name text, gateway_session text UNIQUE, address text, provider text, payload text, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX gs_connections_owner_kind ON gs_connections(owner_id,kind);
CREATE UNIQUE INDEX gs_connections_email_unique ON gs_connections(owner_id,lower(address)) WHERE kind='email' AND address IS NOT NULL;
INSERT INTO gs_connections(id,owner_id,kind,name,payload) SELECT 'legacy-email','admin','email','E-mail comercial',payload FROM integration_settings WHERE name='smtp' ON CONFLICT DO NOTHING;
