-- PostgreSQL lets PUBLIC execute new functions by default. Revoke that so a
-- future SECURITY DEFINER function is not reachable by the connector role.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA staging FROM PUBLIC;

ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA staging
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- A view or materialized view runs with its owner's rights unless it is a
-- security_invoker view. Keep the connector role away from all of them; a
-- later migration can grant a specific, safe view.
DO $$
DECLARE
  relation record;
BEGIN
  FOR relation IN
    SELECT n.nspname, c.relname
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'staging')
      AND c.relkind IN ('v', 'm')
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM stockroom_app',
      relation.nspname,
      relation.relname
    );
  END LOOP;
END $$;
