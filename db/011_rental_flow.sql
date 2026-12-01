CREATE TABLE gs_rental_settings(owner_id text PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,verified_at timestamptz);
CREATE TABLE gs_rental_blocks(owner_id text NOT NULL,id text NOT NULL,equipment_id text NOT NULL,start_date date NOT NULL,end_date date NOT NULL,kind text NOT NULL,notes text,PRIMARY KEY(owner_id,id),CHECK(end_date>start_date));
CREATE INDEX gs_rental_blocks_period ON gs_rental_blocks(owner_id,equipment_id,start_date,end_date);
CREATE TABLE gs_rental_requests(owner_id text NOT NULL,connection_id text NOT NULL,jid text NOT NULL,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner_id,connection_id,jid));
CREATE TABLE gs_rental_events(session_id text NOT NULL,message_id text NOT NULL,owner_id text NOT NULL,connection_id text NOT NULL,jid text NOT NULL,payload jsonb NOT NULL,status text NOT NULL DEFAULT 'queued',created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(session_id,message_id));
CREATE INDEX gs_rental_events_queue ON gs_rental_events(created_at) WHERE status='queued';
