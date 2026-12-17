-- Hostnames of the independent Runly POS shell (platform subdomains and customer-owned domains). The official host
-- lives in configuration, not here. A hostname belongs either to a website or to the POS shell, never both: each
-- table refuses a hostname the other already holds (resolution also rejects an ambiguous host defensively).
CREATE TABLE "pos_app_domain" (
  "hostname" TEXT NOT NULL,
  "company_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "ready" BOOLEAN NOT NULL DEFAULT false,
  "verification_token" TEXT,
  "verified_at" TIMESTAMPTZ,
  "dns_target" TEXT,
  "https_state" TEXT,
  "https_checked_at" TIMESTAMPTZ,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "pos_app_domain_pkey" PRIMARY KEY ("hostname"),
  CONSTRAINT "pos_app_domain_company_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id"),
  CONSTRAINT "pos_app_domain_kind_check" CHECK ("kind" IN ('platform', 'custom')),
  CONSTRAINT "pos_app_domain_state_check" CHECK ("state" IN ('pending', 'assigned', 'released')),
  CONSTRAINT "pos_app_domain_hostname_check" CHECK ("hostname" = lower("hostname") AND "hostname" ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$')
);
CREATE INDEX "pos_app_domain_company_id_idx" ON "pos_app_domain"("company_id");

CREATE FUNCTION pos_app_domain_exclusive() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME = 'pos_app_domain' AND EXISTS (SELECT 1 FROM website_domain WHERE hostname = NEW.hostname) THEN
    RAISE EXCEPTION 'hostname belongs to a website' USING ERRCODE = '23505';
  END IF;
  IF TG_TABLE_NAME = 'website_domain' AND EXISTS (SELECT 1 FROM pos_app_domain WHERE hostname = NEW.hostname) THEN
    RAISE EXCEPTION 'hostname belongs to the POS shell' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_app_domain_exclusive BEFORE INSERT ON "pos_app_domain" FOR EACH ROW EXECUTE FUNCTION pos_app_domain_exclusive();
CREATE TRIGGER website_domain_pos_exclusive BEFORE INSERT ON "website_domain" FOR EACH ROW EXECUTE FUNCTION pos_app_domain_exclusive();
