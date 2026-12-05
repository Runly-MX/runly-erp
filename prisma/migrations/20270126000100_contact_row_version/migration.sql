-- F01-C: database-managed revision for contacts, the offline write version. It changes on every UPDATE of
-- the contact and on every insert/update/delete of its channels, addresses and persons, whoever writes.
-- A child change also moves the contact's updated_at, so incremental offline pulls deliver it.
ALTER TABLE "contact" ADD COLUMN "row_version" INTEGER NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION runly_contact_bump_row_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER contact_row_version_bump BEFORE UPDATE ON "contact"
  FOR EACH ROW EXECUTE FUNCTION runly_contact_bump_row_version();

CREATE OR REPLACE FUNCTION runly_contact_child_bump_row_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE "contact" SET updated_at = (now() AT TIME ZONE 'UTC') WHERE id = NEW.contact_id;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND (TG_OP = 'DELETE' OR OLD.contact_id IS DISTINCT FROM NEW.contact_id) THEN
    UPDATE "contact" SET updated_at = (now() AT TIME ZONE 'UTC') WHERE id = OLD.contact_id;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER contact_channel_row_version AFTER INSERT OR UPDATE OR DELETE ON "contact_channel"
  FOR EACH ROW EXECUTE FUNCTION runly_contact_child_bump_row_version();
CREATE TRIGGER contact_address_row_version AFTER INSERT OR UPDATE OR DELETE ON "contact_address"
  FOR EACH ROW EXECUTE FUNCTION runly_contact_child_bump_row_version();
CREATE TRIGGER contact_person_row_version AFTER INSERT OR UPDATE OR DELETE ON "contact_person"
  FOR EACH ROW EXECUTE FUNCTION runly_contact_child_bump_row_version();
