-- A read-only database login for the nightly backup copy (.github/workflows/backup.yml), so the
-- secret stored at GitHub can read the data but never change or delete anything. Run once as the
-- database owner, after `npm run db:migrate`. Safe to run again.
--
-- Create the login first, with its own long random password (Neon: Roles, New role
-- "luxera_backup") or with:  CREATE ROLE luxera_backup LOGIN PASSWORD '<32+ random characters>';

GRANT USAGE ON SCHEMA public TO luxera_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO luxera_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO luxera_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO luxera_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO luxera_backup;

-- The migration history, so a restored copy knows which migrations it already has.
GRANT USAGE ON SCHEMA drizzle TO luxera_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO luxera_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA drizzle TO luxera_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA drizzle GRANT SELECT ON TABLES TO luxera_backup;
