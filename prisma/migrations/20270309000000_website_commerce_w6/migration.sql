-- Website W6: commerce readiness. Website-owned tables only; stock and promotions stay in the shared Catalog engines.
-- Spec: docs/superpowers/specs/2026-12-20-website-w6-commercial-readiness-design.md

ALTER TABLE website_site
  ADD COLUMN stock_outlet_id uuid,
  ADD COLUMN reservation_minutes integer NOT NULL DEFAULT 30 CHECK (reservation_minutes BETWEEN 30 AND 1440),
  ADD COLUMN stripe_webhook_secret text,
  ADD COLUMN stripe_live_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN commerce_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Orders: payment state stays in `status` (compatible with W1-W5 readers); fulfillment and money breakdown are new.
ALTER TABLE website_order DROP CONSTRAINT IF EXISTS website_order_status_check;
ALTER TABLE website_order
  ADD CONSTRAINT website_order_status_check CHECK (status IN ('pending','paid','failed','expired','cancelled','review','refunded','partially_refunded')),
  ADD COLUMN idempotency_key text,
  ADD COLUMN fulfillment_status text NOT NULL DEFAULT 'unfulfilled'
    CHECK (fulfillment_status IN ('unfulfilled','preparing','ready_for_pickup','shipped','delivered','picked_up','cancelled')),
  ADD COLUMN discount_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  ADD COLUMN shipping_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (shipping_amount >= 0),
  ADD COLUMN refunded_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  ADD COLUMN coupon_code text,
  ADD COLUMN shipping_method jsonb,
  ADD COLUMN shipping_address jsonb,
  ADD COLUMN billing_address jsonb,
  ADD COLUMN customer_phone text,
  ADD COLUMN tracking jsonb,
  ADD COLUMN reservation_state text NOT NULL DEFAULT 'none' CHECK (reservation_state IN ('none','held','released','consumed')),
  ADD COLUMN reserved_until timestamptz,
  ADD COLUMN stripe_payment_intent_id text,
  ADD COLUMN paid_amount numeric(12,2),
  ADD COLUMN price_rule_version integer,
  ADD COLUMN access_token_hash text,
  ADD COLUMN stock_outlet_id uuid,
  ADD CONSTRAINT website_order_refund_bound CHECK (refunded_amount <= total_amount);
CREATE UNIQUE INDEX website_order_idempotency_key ON website_order (site_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX website_order_reservation_idx ON website_order (reserved_until) WHERE reservation_state = 'held';

ALTER TABLE website_order_line
  ADD COLUMN discount_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  ADD COLUMN line_total numeric(12,2),
  ADD COLUMN track_stock boolean NOT NULL DEFAULT false,
  ADD COLUMN variant_label text,
  ADD COLUMN refunded_quantity integer NOT NULL DEFAULT 0 CHECK (refunded_quantity >= 0);

-- Timeline of every order change (payment, stock, fulfillment, refund, notes), newest last.
CREATE TABLE website_order_event (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  order_id uuid NOT NULL REFERENCES website_order(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 60),
  actor_kind text NOT NULL CHECK (actor_kind IN ('system','staff','customer','provider')),
  actor_id uuid,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX website_order_event_order_idx ON website_order_event (order_id, created_at);

-- Provider notifications, one row per provider event id: replays are no-ops.
CREATE TABLE website_payment_event (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'stripe',
  provider_event_id text NOT NULL CHECK (char_length(provider_event_id) BETWEEN 1 AND 255),
  type text NOT NULL,
  order_id uuid,
  result text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, provider, provider_event_id),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);

-- Server cart: one per signed-in account, or per guest token (hash only).
CREATE TABLE website_cart (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  external_account_id uuid REFERENCES external_account(id) ON DELETE CASCADE,
  guest_token_hash text,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  coupon_code text,
  shipping_method_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((external_account_id IS NULL) <> (guest_token_hash IS NULL)),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);
CREATE UNIQUE INDEX website_cart_account_key ON website_cart (site_id, external_account_id) WHERE external_account_id IS NOT NULL;
CREATE UNIQUE INDEX website_cart_guest_key ON website_cart (site_id, guest_token_hash) WHERE guest_token_hash IS NOT NULL;

CREATE TABLE website_customer_address (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  external_account_id uuid NOT NULL REFERENCES external_account(id) ON DELETE CASCADE,
  label text,
  kind text NOT NULL DEFAULT 'shipping' CHECK (kind IN ('shipping','billing')),
  is_default boolean NOT NULL DEFAULT false,
  recipient text NOT NULL,
  phone text,
  line1 text NOT NULL,
  line2 text,
  city text NOT NULL,
  region text,
  postal_code text NOT NULL,
  country text NOT NULL DEFAULT 'MX',
  tax_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);
CREATE INDEX website_customer_address_account_idx ON website_customer_address (external_account_id);

CREATE TABLE website_favorite (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  external_account_id uuid NOT NULL REFERENCES external_account(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (external_account_id, product_id),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);

-- Return, cancellation and purchase-support requests (Runly has no help-desk module; Ticketing is event ticketing).
CREATE TABLE website_customer_request (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  request_number integer NOT NULL,
  order_id uuid REFERENCES website_order(id) ON DELETE SET NULL,
  external_account_id uuid REFERENCES external_account(id) ON DELETE SET NULL,
  contact_id uuid,
  kind text NOT NULL CHECK (kind IN ('return','cancellation','support')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','approved','rejected','resolved','closed')),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 160),
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  customer_email text,
  customer_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, request_number),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);
CREATE INDEX website_customer_request_site_idx ON website_customer_request (company_id, site_id, status, created_at DESC);
CREATE INDEX website_customer_request_order_idx ON website_customer_request (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE website_customer_request_message (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  request_id uuid NOT NULL REFERENCES website_customer_request(id) ON DELETE CASCADE,
  author_kind text NOT NULL CHECK (author_kind IN ('customer','staff','system')),
  author_id uuid,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  file_ids uuid[] NOT NULL DEFAULT '{}',
  internal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX website_customer_request_message_idx ON website_customer_request_message (request_id, created_at);

CREATE TABLE website_coupon (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{3,40}$'),
  kind text NOT NULL CHECK (kind IN ('percent','amount')),
  value numeric(12,4) NOT NULL CHECK (value > 0),
  min_subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redeemed_count integer NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  valid_from timestamptz,
  valid_to timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'percent' OR value <= 100),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from < valid_to),
  CHECK (max_redemptions IS NULL OR redeemed_count <= max_redemptions),
  UNIQUE (site_id, code),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);

-- One redemption per paid order: counted at payment, never at quote time.
CREATE TABLE website_coupon_redemption (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  coupon_id uuid NOT NULL REFERENCES website_coupon(id) ON DELETE CASCADE,
  order_id uuid NOT NULL UNIQUE REFERENCES website_order(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE website_shipping_method (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description text,
  kind text NOT NULL CHECK (kind IN ('delivery','pickup')),
  price numeric(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  free_over numeric(12,2) CHECK (free_over IS NULL OR free_over >= 0),
  outlet_id uuid,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'pickup' OR outlet_id IS NOT NULL),
  FOREIGN KEY (company_id, site_id) REFERENCES website_site(company_id, id)
);
CREATE INDEX website_shipping_method_site_idx ON website_shipping_method (company_id, site_id, active, position);

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['website_order_event','website_payment_event','website_cart','website_customer_address','website_favorite',
    'website_customer_request','website_customer_request_message','website_coupon','website_coupon_redemption','website_shipping_method'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY website_backend_only ON %I AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false)',t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC',t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I',t,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
