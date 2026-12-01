CREATE TABLE gs_automation_targets(connection_id text PRIMARY KEY REFERENCES gs_connections(id) ON DELETE CASCADE,workflow_owner text NOT NULL,phone text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gs_master_pilot_state(id boolean PRIMARY KEY DEFAULT true CHECK(id),initialized_at timestamptz NOT NULL DEFAULT now());
