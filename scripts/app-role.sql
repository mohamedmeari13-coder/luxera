-- The shop's own database login, with only the rights it needs. Run once as the database owner
-- (the login that runs migrations), right after the first `npm run db:migrate`. Safe to run again.
--
-- The shop then connects as luxera_app (DATABASE_URL), and only migrations use the owner
-- (DATABASE_MIGRATION_URL). A fault or a break-in through the shop can then read and change rows,
-- but never drop or alter a table, switch off the triggers that guard the audit log and the
-- payment trail, or read the migration history.
--
-- Create the login first, with a long random password, in the provider's console (Neon: Roles,
-- New role "luxera_app") or with:  CREATE ROLE luxera_app LOGIN PASSWORD '<32+ random characters>';
-- Never put that password in this file or in the repository.

GRANT USAGE ON SCHEMA public TO luxera_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO luxera_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO luxera_app;

-- Tables and sequences that later migrations add get the same rights (migrations run as this owner).
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO luxera_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO luxera_app;

-- Evidence is append-only for the shop: it adds entries and reads them, never changes or removes one.
-- (Old audit entries past their retention period are removed with the owner login, not by the shop.)
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM luxera_app;
REVOKE UPDATE, DELETE, TRUNCATE ON payment_events FROM luxera_app;

-- Nobody but the owner creates objects in the shop's schema (the default since Postgres 15).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
