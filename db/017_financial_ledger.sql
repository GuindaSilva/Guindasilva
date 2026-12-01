ALTER TABLE gs_quote_payments ADD COLUMN entry_date date;
UPDATE gs_quote_payments SET entry_date=(paid_at AT TIME ZONE 'America/Sao_Paulo')::date;
ALTER TABLE gs_quote_payments ALTER COLUMN entry_date SET DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo')::date);
ALTER TABLE gs_quote_payments ALTER COLUMN entry_date SET NOT NULL;
ALTER TABLE gs_quote_payments ADD COLUMN description text;
ALTER TABLE gs_quote_payments ADD COLUMN category text NOT NULL DEFAULT 'Locação e serviços';
CREATE TABLE gs_finance_entries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id text NOT NULL,description text NOT NULL,type text NOT NULL CHECK(type IN ('Receita','Despesa')),category text NOT NULL,amount_cents bigint NOT NULL CHECK(amount_cents>0),entry_date date NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX gs_finance_entries_owner_date ON gs_finance_entries(owner_id,entry_date DESC);
