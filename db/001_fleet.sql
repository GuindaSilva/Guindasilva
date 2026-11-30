-- PostgreSQL: aplicar apenas em banco novo Guindasilva, após revisão.
BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE fleet_equipment (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL, category text NOT NULL, brand text, model text,
 plate text UNIQUE, description text, capacity_t numeric CHECK(capacity_t > 0),
 active boolean NOT NULL DEFAULT true, ai_visible boolean NOT NULL DEFAULT false,
 public_visible boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fleet_media (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), equipment_id uuid NOT NULL REFERENCES fleet_equipment(id),
 object_key text NOT NULL, media_type text NOT NULL, public_visible boolean NOT NULL DEFAULT false
);
CREATE TABLE fleet_blocks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), equipment_id uuid NOT NULL REFERENCES fleet_equipment(id),
 period tstzrange NOT NULL CHECK(NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)),
 kind text NOT NULL CHECK(kind IN ('reservation','operation','maintenance')),
 active boolean NOT NULL DEFAULT true, notes text,
 EXCLUDE USING gist (equipment_id WITH =, period WITH &&) WHERE (active)
);
COMMIT;
-- Disponibilidade: equipment.active AND equipment.ai_visible AND NOT EXISTS
-- (SELECT 1 FROM fleet_blocks b WHERE b.equipment_id=equipment.id AND b.active AND b.period && tstzrange($1,$2,'[)'))
