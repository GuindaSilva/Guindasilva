CREATE TABLE gs_quote_payments(quote_id uuid PRIMARY KEY REFERENCES gs_sales_quotes(id),owner_id text NOT NULL,revision integer NOT NULL,amount_cents bigint NOT NULL CHECK(amount_cents>=0),paid_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX gs_quote_payments_owner ON gs_quote_payments(owner_id,paid_at DESC);
