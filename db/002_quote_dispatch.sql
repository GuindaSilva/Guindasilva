-- Estrutura inicial de fila de envio; vínculo com tabela de orçamento após migração.
BEGIN;
CREATE TABLE quote_dispatch (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), quote_id text NOT NULL, revision text NOT NULL,
 channel text NOT NULL CHECK(channel IN ('whatsapp','email')), recipient text NOT NULL,
 document_key text NOT NULL, state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','accepted','delivered','failed','unknown')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), provider_id text, last_error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(quote_id,revision,channel,recipient)
);
COMMIT;
