# ADR-0001: Scenario Isolation Strategy

- Status: Accepted
- Date: 2026-12-04

## Context

`pg-rollout-check` runs three distinct verification scenarios per invocation:

- **Scenario A (Baseline Verification)**: `baseline.migrate` -> `fixtures` -> `baseline.test` -> optional baseline-scoped assertions.
- **Scenario B (Backward Compatibility)**: `baseline.migrate` -> `fixtures` -> `candidate.migrate` -> data integrity assertions -> `baseline.test`.
- **Scenario C (Candidate Compatibility)**: `baseline.migrate` -> `fixtures` -> `candidate.migrate` -> `candidate.test`.

Application test suites (`baseline.test`, `candidate.test`) routinely mutate rows, advance sequences, or leave residual transaction/table state. Scenario B must observe the exact clean post-fixture, post-candidate state without pollution from Scenario A, and Scenario C must not be polluted by mutations performed by `baseline.test` in Scenario B.

We evaluated two architectures:
1. **Three separate PostgreSQL containers** (one per scenario).
2. **One ephemeral PostgreSQL container with three freshly created, uniquely named isolated databases** (`pgrc_a_<hex>`, `pgrc_b_<hex>`, `pgrc_c_<hex>`), each dropped immediately after its scenario finishes.

## Decision

Choose **Option 2: One ephemeral PostgreSQL container per run, with three freshly created isolated databases**, dropping each database after its scenario completes.

## Rationale

1. **Data and schema isolation**: In PostgreSQL, separate databases within a cluster have completely independent catalogs (`pg_class`, `pg_attribute`, tables, views, functions, sequences, schemas, extensions). Writes or schema mutations in `pgrc_a_*` cannot leak into `pgrc_b_*` or `pgrc_c_*`.
2. **Startup latency & CI resource efficiency**: Booting 1 container takes ~1.5–4s locally or in CI; booting 3 containers triples startup overhead and memory pressure on constrained CI runners (`ubuntu-latest` 2–4 vCPU). `CREATE DATABASE` + replaying baseline migrations takes milliseconds to a few seconds and provides deterministic replay fidelity.
3. **Why not `CREATE DATABASE ... TEMPLATE`?** While cloning a template database could skip replaying baseline migrations, active connection teardown or extensions/session quirks on template locks can cause subtle flakiness across ORMs (e.g., Prisma/Drizzle connection pools). Explicitly creating a fresh database and replaying `baseline.migrate` + `fixtures` in Scenarios B and C is simpler, deterministic, and tests migration replayability directly.
4. **Why not per-transaction rollback?** External subprocesses (`prisma migrate deploy`, `drizzle-kit migrate`, app test runners) manage their own connections and transactions, so wrapping an entire external command in a parent transaction is impossible.

## Consequences & Known Limitations

- **Cluster-global objects**: PostgreSQL roles (`CREATE ROLE`, `ALTER ROLE`), tablespaces, and `ALTER SYSTEM` cluster settings are shared across all databases in a PostgreSQL cluster. If a migration creates or alters cluster-wide roles (e.g., `CREATE ROLE app_user`), Scenario B and Scenario C share the same cluster-level role catalog, and `CREATE ROLE` without `IF NOT EXISTS` could fail on replay.
- **Mitigation**: Document this limitation clearly in `README.md` and `PROJECT_SPEC.md`. Users whose migrations mutate cluster-global state can use separate config runs or `CREATE ROLE` guards. If future demand warrants it, `--isolate-containers` can be added without breaking the config schema.
