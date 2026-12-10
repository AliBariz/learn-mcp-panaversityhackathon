DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
    CREATE ROLE stockroom_app LOGIN;
  END IF;
END
$$;

-- A SQL-created role is not a superuser. NOSUPERUSER needs a superuser here,
-- so leave that attribute alone and set the rest explicitly.
ALTER ROLE stockroom_app WITH
  LOGIN
  NOBYPASSRLS
  NOCREATEDB
  NOCREATEROLE
  NOREPLICATION;

DO $$
BEGIN
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO stockroom_app',
    current_database()
  );
END
$$;

GRANT USAGE ON SCHEMA public TO stockroom_app;
GRANT USAGE ON SCHEMA staging TO stockroom_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO stockroom_app;
GRANT SELECT ON staging.flat_sales TO stockroom_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO stockroom_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO stockroom_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA staging
  GRANT SELECT ON TABLES TO stockroom_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO stockroom_app;

REVOKE CREATE ON SCHEMA public FROM stockroom_app;
REVOKE CREATE ON SCHEMA staging FROM stockroom_app;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM stockroom_app;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM stockroom_app;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM stockroom_app;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA staging FROM stockroom_app;

REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM CURRENT_USER;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM CURRENT_USER;
