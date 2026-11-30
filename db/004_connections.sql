CREATE TABLE integration_settings (name text PRIMARY KEY, payload text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
