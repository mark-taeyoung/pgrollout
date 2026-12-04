# ADR-0002: Error Classification and Factual SQLSTATE Observation

- Status: Accepted
- Date: 2026-12-04

## Context

`pg-rollout-check` executes arbitrary external commands (ORM CLIs, shell scripts, Jest/Vitest/Pytest/Go test runners) across three scenarios. When a migration or compatibility check fails, users and CI pipelines need:

1. Clear separation between **verification failures** (breaking migration, failing assertion, incompatible old/new app) and **tool/environment/baseline errors** (bad config, Docker unavailable, already-broken baseline).
2. Factual PostgreSQL diagnostics (`PostgreSQL error: <condition_name>`, `SQLSTATE: <code>`) without guessing causes or relying on fragile ORM-specific error string scraping.

## Decision

### 1. Three Exit Codes

- `0` (`COMPATIBLE`): All configured checks passed.
- `1` (`INCOMPATIBLE` / `MIGRATION_FAILED`): Baseline was valid, and the candidate migration failed, violated data integrity assertions, or broke previous/candidate application compatibility.
- `2` (`CONFIG_ERROR` / `INFRASTRUCTURE_ERROR` / `INVALID_BASELINE`): Configuration validation failed, Docker/PostgreSQL failed to start or stay healthy, an unexpected internal replay/DB setup error occurred, or the baseline itself failed (`baseline.migrate`, fixtures, `baseline.test`, or baseline assertions).

### 2. Factual PostgreSQL Server-Log SQLSTATE Observation

Instead of trying to parse dozens of ORM error formats (Prisma `P2022`, Drizzle query wrappers, SQLAlchemy, `pg`, Go `pgx`, etc.), we configure the ephemeral PostgreSQL server itself with:

- `log_line_prefix = '[pgrollout:%d:%e] '` (`%d` = database name, `%e` = SQLSTATE code)
- `log_min_error_statement = error`

While the container runs, `pg-rollout-check` streams the PostgreSQL container logs into `PostgresLogObserver`, indexing observed `ERROR` / `FATAL` / `PANIC` events strictly by isolated database name (`pgrc_a_*`, `pgrc_b_*`, `pgrc_c_*`) and stripping/redacting any secrets.

- When `pg-rollout-check` executes SQL directly (fixtures or assertions via `pg`), it reads `DatabaseError.code` directly from the PostgreSQL wire protocol error.
- When an external subprocess fails (`candidate.migrate`, `baseline.test`, `candidate.test`), `pg-rollout-check` retrieves PostgreSQL errors observed on that scenario's exact database name during the step window.
- SQLSTATE codes are mapped strictly against PostgreSQL Appendix A condition names (e.g., `42703` -> `undefined_column`). Unknown or unobserved codes are reported as unobserved rather than guessed.

## Consequences

- **ORM & language agnostic**: Even if a Python, Go, Rust, or Java test runner swallows or reformats a PostgreSQL exception into an HTTP 500 or generic test failure, PostgreSQL itself still emits `[pgrollout:<db>:<sqlstate>] ERROR: ...`, letting `pg-rollout-check` report the exact factual `SQLSTATE` and condition name.
- **Zero hallucination / speculation**: If an application test fails without hitting PostgreSQL (e.g., an assertion failure on missing JSON key or connection refusal), no fake SQLSTATE is fabricated.
- **Implementation fallback**: If passing `-c log_line_prefix=...` via container startup command interferes with any custom image entrypoint, `pg-rollout-check` can apply `ALTER SYSTEM SET log_line_prefix = ...; SELECT pg_reload_conf();` right after startup as a backup.
