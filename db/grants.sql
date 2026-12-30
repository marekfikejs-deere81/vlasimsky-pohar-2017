-- Práva role app_runtime (server). Spouští se při každé migraci.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    RAISE NOTICE 'Role app_runtime neexistuje, práva přeskočena.';
    RETURN;
  END IF;
  GRANT USAGE ON SCHEMA public TO app_runtime;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
  REVOKE INSERT, UPDATE, DELETE ON admin_user FROM app_runtime;
  REVOKE UPDATE, DELETE ON audit_log FROM app_runtime;
  REVOKE DELETE ON schedule_change FROM app_runtime;
  REVOKE INSERT, DELETE ON tournament, team, block, lunch_window FROM app_runtime;
  IF to_regclass('public.lunch_setting') IS NOT NULL THEN
    REVOKE INSERT, DELETE ON lunch_setting FROM app_runtime;
    GRANT EXECUTE ON FUNCTION smazat_emaily() TO app_runtime;
  END IF;
  REVOKE ALL ON schema_migrations FROM app_runtime;
END $$;
