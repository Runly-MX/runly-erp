-- Least privilege for the Content Intelligence trigger functions. They are SECURITY INVOKER trigger functions that only run when
-- file_asset / derivative rows change; PostgreSQL checks EXECUTE when the trigger is created, never when it fires, and the roles
-- that write those tables (the API's database owner) own the functions. No other role needs EXECUTE, so the implicit PUBLIC grant
-- is removed. Triggers keep working; a direct call by any other role is refused. Idempotent and safe to re-run.
REVOKE ALL ON FUNCTION runly_content.invalidate_file() FROM PUBLIC;
REVOKE ALL ON FUNCTION runly_content.enqueue_file() FROM PUBLIC;
REVOKE ALL ON FUNCTION runly_content.update_totals() FROM PUBLIC;
REVOKE ALL ON FUNCTION runly_content.record_derivative_object() FROM PUBLIC;
