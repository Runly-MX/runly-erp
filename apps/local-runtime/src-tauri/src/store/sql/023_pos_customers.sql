-- AirFlow D2 customers: the company's POS customers, minimal (id, display name, price group), replaced whole on each
-- sync. No phone, email, address, credit or points ever reach the register. A cart may name one; its price group
-- feeds the offline price rules and the sale carries { id, priceGroup } to the instance, which checks both.
CREATE TABLE pos_customer (
  company_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  price_group TEXT,
  synced_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, customer_id)
);
CREATE INDEX pos_customer_name ON pos_customer(company_id, name_norm);
