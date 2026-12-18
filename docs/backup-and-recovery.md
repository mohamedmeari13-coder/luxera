# Backup and recovery

Everything the shop knows lives in its Postgres database: products **and their photos**, orders,
customers, staff, settings, messages, the audit log. The code lives in git. The keys live in the host's
settings and the owner's password manager. So a backup of the database is a backup of the shop.

**Status:** prepared, not yet copying. Copies start once the live database exists and the
`BACKUP_DATABASE_URL` and `BACKUP_PASSPHRASE` repository secrets are added (`docs/deployment.md`); until
then each nightly run only notes that backups are not set up, and passes. The read-only backup login's
rights are tested (`tests/database-roles.test.ts`); a real copy and a real restore have not run yet, so
practise one before launch.

## Two layers

| Layer                                   | What                                                                                                   | Loses at most | Kept                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------- | -------------------------------------------------------------------------- |
| 1. The provider's point-in-time restore | The database can be wound back to any minute in its restore window                                     | minutes       | the plan's restore window: choose at least 7 days for a shop taking orders |
| 2. A nightly encrypted copy at GitHub   | `.github/workflows/backup.yml`: `pg_dump`, encrypted with AES-256 by a passphrase only the owner holds | up to a day   | 30 days                                                                    |

Layer 1 is for "someone deleted the wrong thing at 14:05". Layer 2 is for when the provider itself, or
the account, is the problem: the copy is somewhere else and can be restored into any Postgres.

## Setting it up

1. **Point-in-time restore:** in the provider's settings (Neon: the project's history/restore window),
   set at least 7 days. Check what your plan includes.
2. **Backup login:** create `luxera_backup` with its own long random password (Neon: Roles, New role),
   then apply `scripts/backup-role.sql` as the owner. It can read everything and change nothing, so the
   secret kept at GitHub can't be used to alter the shop.
3. **GitHub secrets** (repository, Settings, Secrets and variables, Actions):
   - `BACKUP_DATABASE_URL`: `luxera_backup` on the **direct** (unpooled) address;
   - `BACKUP_PASSPHRASE`: a long passphrase. Keep it in the password manager too: without it no copy can
     be opened, and GitHub never shows a secret again.
4. In the Actions tab, run "Nightly database backup" once by hand and check it is green and has an
   artifact. From then on it runs every night at 01:15 UTC.

## Restoring

### A: wind back to a moment (layer 1)

Use when data was lost or damaged in the last days.

1. Put the shop in a quiet state: tell staff to stop editing.
2. In the provider (Neon: Branches, restore, or first create a branch at the chosen time to look at it),
   pick a moment **just before** the mistake and restore.
3. The addresses stay the same, so the shop carries on. Check the admin panel: the last orders, the
   product that was lost.
4. Read "after any restore" below.

### B: from a nightly copy (layer 2)

Use when the provider's restore can't help.

1. GitHub, Actions, "Nightly database backup", the run of the chosen night, Artifacts: download it and
   unzip it to get `luxera-database-YYYY-MM-DD.dump.gpg`.
2. Decrypt it (on Windows with Gpg4win installed; it asks for the passphrase):

   ```powershell
   gpg --output db.dump --decrypt luxera-database-YYYY-MM-DD.dump.gpg
   ```

3. Create a new, empty database, and its `luxera_app` and `luxera_backup` logins.
4. Restore with the owner login on the direct address (PostgreSQL client tools, version 18):

   ```powershell
   pg_restore --no-owner --no-privileges --dbname "<owner, direct address>" db.dump
   ```

5. Apply `scripts/app-role.sql` and `scripts/backup-role.sql` as the owner (the copy carries no rights).
6. Run `npm run db:migrate` with `DATABASE_MIGRATION_URL` set to the new database: it adds only the
   migrations newer than the copy, if any.
7. Point the host's `DATABASE_URL` and `DATABASE_MIGRATION_URL` (and the backup secret) at the new
   database, and redeploy.
8. **Delete `db.dump`** and the decrypted files: they hold customers' personal details unencrypted.

### After any restore

Anything that happened after the restored moment is gone from the shop, but not from the outside world:

- **Payments:** look in each payment provider's dashboard for payments after that moment. Those orders
  must be entered again, or the customers contacted and refunded. Never mark an order paid without the
  provider's record.
- **Parcels:** labels booked after that moment still exist at the carriers.
- **Tax documents:** documents issued after that moment exist at the invoicing service.
- **Messages:** customers may have had emails the shop no longer remembers sending.
- **Staff:** passwords or authenticator apps changed after that moment are back to the old ones.

Write down what was restored, from when, how long it took, and what was re-entered.

## Practice

Once a month, and before launch: restore the latest nightly copy into a scratch database (a Neon branch
is enough) by steps B1–B5, check that the product, order and customer counts look right, note how long
it took, then delete the scratch database and the decrypted files. A backup that has never been restored
is only a hope.

## Targets

- Data loss: at most a few minutes (layer 1), at most a day if the provider itself fails (layer 2).
- Time to recover: under 2 hours, measured in the monthly practice.
