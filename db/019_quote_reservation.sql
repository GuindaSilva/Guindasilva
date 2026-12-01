ALTER TABLE gs_rental_blocks ADD COLUMN quote_id uuid REFERENCES gs_sales_quotes(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX gs_rental_blocks_quote_equipment ON gs_rental_blocks(owner_id,quote_id,equipment_id) WHERE quote_id IS NOT NULL;
