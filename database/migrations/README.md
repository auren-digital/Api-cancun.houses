# Safe migration policy

`schema.sql` is the bootstrap schema for a new database. It does not update an existing installation.

For existing installations, add a numbered SQL file here for each change. Before applying it:

1. Take and verify a database backup.
2. Check the current schema and data for incompatibilities (for example duplicate `(provider, provider_reference)` values before adding its unique index).
3. Prefer additive columns and indexes. Do not drop or rewrite data in an application deployment.
4. Apply the migration once during a maintenance window with a database account scoped to this database.
5. Verify row counts, indexes, and application health, then record the migration version in the deployment notes.

MySQL and MariaDB DDL can implicitly commit, so multi-statement schema changes are not assumed to be atomic. Keep destructive cleanup as a separately reviewed operation with an explicit backup and rollback plan; none is included here.
