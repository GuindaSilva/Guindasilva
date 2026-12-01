-- Keep the original global identity for audit and internal compatibility.
ALTER TABLE gs_sales_quotes ADD COLUMN commercial_number bigint;
WITH numbered AS (
 SELECT id,row_number() OVER(PARTITION BY owner_id ORDER BY created_at,number,id) AS seq
 FROM gs_sales_quotes
) UPDATE gs_sales_quotes q SET commercial_number=n.seq FROM numbered n WHERE n.id=q.id;
ALTER TABLE gs_sales_quotes ALTER COLUMN commercial_number SET NOT NULL;
ALTER TABLE gs_sales_quotes ADD CONSTRAINT gs_sales_quotes_owner_commercial_number_key UNIQUE(owner_id,commercial_number);
CREATE TABLE gs_quote_number_counters(owner_id text PRIMARY KEY,last_number bigint NOT NULL CHECK(last_number>0));
INSERT INTO gs_quote_number_counters(owner_id,last_number)
 SELECT owner_id,max(commercial_number) FROM gs_sales_quotes GROUP BY owner_id;
CREATE FUNCTION gs_assign_quote_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO gs_quote_number_counters(owner_id,last_number) VALUES(NEW.owner_id,1)
 ON CONFLICT(owner_id) DO UPDATE SET last_number=gs_quote_number_counters.last_number+1
 RETURNING last_number INTO NEW.commercial_number;
 RETURN NEW;
END; $$;
CREATE TRIGGER gs_assign_quote_number_before_insert BEFORE INSERT ON gs_sales_quotes
 FOR EACH ROW EXECUTE FUNCTION gs_assign_quote_number();
