CREATE TABLE gs_workflow_catalog(owner_id text PRIMARY KEY,initialized_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gs_workflows(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id text NOT NULL,name text NOT NULL,definition jsonb NOT NULL,active boolean NOT NULL DEFAULT false,revision int NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX gs_workflows_owner ON gs_workflows(owner_id,created_at);
CREATE UNIQUE INDEX gs_workflows_one_active ON gs_workflows(owner_id) WHERE active;
