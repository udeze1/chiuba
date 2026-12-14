# 01. Connection and project identity verification (done before any query)

| Check | Result |
|---|---|
| Supabase CLI installed and version | `supabase 2.108.0` (npm global) |
| `supabase db query` exists, supports `--linked` ("Queries the linked project's database via Management API") and `-f/--file` | yes (`supabase db query --help`) |
| Linked project reference (local file `supabase/.temp/project-ref`) | `pjvspgmciblnmmulkena` |
| Known Chiuba-dev reference (Day 7/30/32 evidence, Day 32 `m2_identity.txt`) | `pjvspgmciblnmmulkena` |
| Exact match | **YES** |
| `supabase/.temp/linked-project.json` name | `Chiuba-dev` |
| `supabase projects list` (Management API, read-only listing), filtered | **1 project visible to this account**: ref `pjvspgmciblnmmulkena`, name **`Chiuba-dev`**, region `eu-west-1`, status `ACTIVE_HEALTHY` |
| Any other project (e.g. a production project) visible or linked | **No**: the list contains only Chiuba-dev |
| In-session confirmation | every query returned `database=postgres`, `transaction_read_only = on`, `in_recovery=false`, PostgreSQL 17.6, `current_user = session_user = postgres` |
| Credentials printed or stored | **none**. The access token is held by the CLI; the CLI's own message "Initialising login role…" appears on each call (it creates/uses its temporary login role `cli_login_postgres`; no data is written by the queries; this is the same known side effect noted on Days 4, 8 and 30) |

Verdict: the target is positively identified as **Chiuba-dev**, not production. Production was not reachable from this CLI session and was not accessed.

## Read-only guarantee used
Each script is exactly `BEGIN READ ONLY; SELECT …; ROLLBACK;` (3 statements). Before every run I verified: first statement, last statement, semicolon count of 3, and a keyword scan (INSERT, UPDATE, DELETE, TRUNCATE, CREATE, ALTER, DROP, GRANT, REVOKE, COPY, CALL, PERFORM, SET, DO, VACUUM, LOCK, COMMENT, RESET, NEXTVAL, SETVAL, …) of the non-comment text with string literals removed: no hits. Every result shows `transaction_read_only: on`, i.e. the server itself enforced read-only. Only non-mutating functions were called (`count, md5, string_agg, jsonb_*, has_function_privilege, has_schema_privilege, pg_has_role, pg_get_*, to_regclass, current_setting, version, pg_is_in_recovery, is_wildcard_permissions` (IMMUTABLE SQL, read from the baseline)).
