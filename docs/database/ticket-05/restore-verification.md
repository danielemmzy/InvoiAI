# Ticket 5 staging backup and restore evidence — 2026-11-30

- Source was the staging project `woobcttpojvnegwnheds`; the source project was not used.
- Created a real custom-format `pg_dump` from PostgreSQL 17.12 using PostgreSQL 17 client tooling.
- Restored with `pg_restore --exit-on-error` into a disposable Supabase PostgreSQL 17.12.004 database. Restore completed successfully. An earlier restore attempt against a local 17.6 image stopped on the version-specific `pg_attver` setting; no data was changed in staging, and the restore was repeated against the matching 17.12 image.
- Verification compared the complete table-name sets across `public`, `auth`, and `storage` (128 tables) and the extension-name sets (8); both matched between the dump and restored database.
- The staging snapshot was empty of application data. `organizations`, `auth.users`, `documents`, and `audit_logs` each had 0 rows in the snapshot and restored database. No customer records or storage objects were copied from the source project.
- This verifies PostgreSQL backup/restore of the current empty staging snapshot. It does not verify application-record recovery from a populated database; use synthetic records for that scenario.
- Cleanup note: the disposable restore service on local port 55433 could not be administratively reached without its original local credentials, and Docker control was unavailable. The restored empty database may remain in that disposable local service. No production or source database was touched.
