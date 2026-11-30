CREATE TABLE customers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
 document text, email text, phone text, address text, notes text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE quotes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 customer_id uuid NOT NULL REFERENCES customers(id),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','accepted','rejected','expired')),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'),
 total_cents bigint NOT NULL CHECK(total_cents>=0),
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 action text NOT NULL, entity_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);