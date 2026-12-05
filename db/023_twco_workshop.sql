-- TW & Co: isolated workshop domain. Apply only on a dedicated TW & Co database.
CREATE TABLE tw_vehicles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 customer_id uuid NOT NULL REFERENCES customers(id),
 plate text NOT NULL UNIQUE CHECK(plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
 make text NOT NULL, model text NOT NULL, model_year integer CHECK(model_year BETWEEN 1900 AND 2100),
 color text, vin text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tw_vehicles_customer ON tw_vehicles(customer_id);
CREATE TABLE tw_work_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 vehicle_id uuid NOT NULL REFERENCES tw_vehicles(id),
 customer_id uuid NOT NULL REFERENCES customers(id),
 status text NOT NULL DEFAULT 'received' CHECK(status IN ('received','inspection','awaiting_approval','approved','in_service','ready','paid','cancelled')),
 mileage_km integer CHECK(mileage_km>=0),
 complaint text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
 created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), ready_at timestamptz, paid_at timestamptz,
 CHECK((status='paid')=(paid_at IS NOT NULL))
);
CREATE INDEX tw_orders_vehicle ON tw_work_orders(vehicle_id,created_at DESC);
CREATE INDEX tw_orders_customer ON tw_work_orders(customer_id,created_at DESC);
CREATE INDEX tw_orders_status ON tw_work_orders(status,created_at DESC);
CREATE TABLE tw_findings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES tw_work_orders(id),
 component text NOT NULL, description text NOT NULL,
 severity text NOT NULL DEFAULT 'recommended' CHECK(severity IN ('informational','recommended','urgent')),
 created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tw_finding_photos (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 finding_id uuid NOT NULL REFERENCES tw_findings(id),
 storage_key text NOT NULL UNIQUE, mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 5000000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tw_catalog (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('part','service')),
 name text NOT NULL, sku text UNIQUE, unit_cents bigint NOT NULL CHECK(unit_cents>=0),
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE tw_estimates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES tw_work_orders(id),
 version integer NOT NULL CHECK(version>0),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','approved','rejected','superseded')),
 total_cents bigint NOT NULL CHECK(total_cents>=0),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 created_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, approved_by text, approval_channel text,
 UNIQUE(order_id,version)
);
CREATE UNIQUE INDEX tw_one_approved_estimate ON tw_estimates(order_id) WHERE status='approved';
CREATE TABLE tw_order_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES tw_work_orders(id),
 actor text NOT NULL, action text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tw_payments (
 order_id uuid PRIMARY KEY REFERENCES tw_work_orders(id),
 estimate_id uuid NOT NULL UNIQUE REFERENCES tw_estimates(id),
 ledger_id uuid UNIQUE REFERENCES gs_finance_entries(id),
 amount_cents bigint NOT NULL CHECK(amount_cents>=0),
 method text NOT NULL, registered_by text NOT NULL,
 paid_at timestamptz NOT NULL DEFAULT now(),
 CHECK(amount_cents=0 OR ledger_id IS NOT NULL)
);
CREATE TABLE tw_notification_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES tw_work_orders(id),
 event text NOT NULL CHECK(event IN ('estimate_sent','vehicle_ready')),
 version integer NOT NULL DEFAULT 1,
 connection_id text NOT NULL, recipient text NOT NULL, payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','accepted','failed','unknown')),
 attempts integer NOT NULL DEFAULT 0, provider_id text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(order_id,event,version)
);
