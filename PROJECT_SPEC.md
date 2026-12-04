# PG Rollout Check — Project Specification

- Package Name: `pg-rollout-check`
- License: Apache-2.0
- Primary Language: TypeScript (ESM, strict mode, Node.js >=22.22.0)
- Core Runtime Dependencies: `@testcontainers/postgresql`, `pg`, `zod`, `commander`

## 1. Mission & Scope

`pg-rollout-check` verifies PostgreSQL schema migrations against **real PostgreSQL** instances before deployment, focusing on rolling-deployment compatibility where the previous application version and candidate migration coexist on the same database.

### In Scope (MVP / P0–P1)

- Ephemeral PostgreSQL lifecycle management via `@testcontainers/postgresql`
- Isolated per-scenario databases (`pgrc_a_*`, `pgrc_b_*`, `pgrc_c_*`)
- Three-scenario behavioral verification (Scenario A: Baseline, Scenario B: Backward Compatibility, Scenario C: Candidate Compatibility)
- Deterministic SQL fixture loading
- Read-only boolean SQL data integrity assertions (`when: "after-candidate" | "both"`)
- Strict declarative configuration (`rollout-check.json`) with JSON Schema
- Per-command timeouts and POSIX process-group cleanup
- Factual PostgreSQL `SQLSTATE` & condition extraction via server logs and wire errors
- Human-readable terminal reports and versioned JSON reports (`reportSchemaVersion: "1"`)
- CI exit codes (`0`, `1`, `2`)
- Standalone integration examples: Raw SQL, Prisma 7, Drizzle Kit, GitHub Actions

### Explicitly Out of Scope (Future / P2)

- Automatic Git worktree / revision checkout management
- GitHub Action marketplace package distribution
- SARIF output
- Static SQL AST linting / lock-contention load testing / multi-million-row simulation
- Optional AI remediation suggestions
- Any SaaS backend, telemetry, login, or paid tier

---

## 2. Verification Model

```
┌───────────────────────────── Ephemeral PostgreSQL Container ─────────────────────────────┐
│                                                                                           │
│  Scenario A (db_a): baseline.migrate ─▶ fixtures ─▶ baseline.test ─▶ baseline assertions │
│     └─ Fail ─▶ Stop early, mark B/C SKIPPED, Result: INVALID_BASELINE (exit 2)            │
│                                                                                           │
│  Scenario B (db_b): baseline.migrate ─▶ fixtures ─▶ candidate.migrate                     │
│     ├─ candidate.migrate fails ─▶ Result: MIGRATION_FAILED (exit 1)                       │
│     └─ candidate.migrate ok ─▶ assertions (RO tx) ─▶ baseline.test                        │
│                                                                                           │
│  Scenario C (db_c): baseline.migrate ─▶ fixtures ─▶ candidate.migrate ─▶ candidate.test   │
│                                                                                           │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

### Verification Guarantees and Limitations

- **What passing means**: Under the configured PostgreSQL image/version, fixtures, assertions, and application test suites, Scenarios A, B, and C completed without error.
- **What passing does NOT guarantee**: Compatibility with production query paths not covered by `baseline.test`/`candidate.test`, production data edge cases absent from `fixtures`, data invariants without `assertions`, or lock contention / table rewrite duration on large production tables. Every report explicitly lists unverified areas.

---

## 3. CLI Interface & Exit Codes

Commands:
- `pg-rollout-check init [--config <path>] [--template raw-sql|prisma|drizzle] [--force]`
- `pg-rollout-check validate [--config <path>] [--allow-external-paths]`
- `pg-rollout-check run [--config <path>] [--format text|json] [--verbose] [--allow-external-paths] [--postgres-image <image>]`
- `pg-rollout-check --version`
- `pg-rollout-check --help`

Exit codes:
- `0`: `COMPATIBLE` — all configured checks passed.
- `1`: `MIGRATION_FAILED` or `INCOMPATIBLE` — baseline was valid, and candidate migration, data integrity assertions, previous app compatibility, or candidate app compatibility failed.
- `2`: `CONFIG_ERROR`, `INFRASTRUCTURE_ERROR`, or `INVALID_BASELINE` — invalid configuration, Docker/PostgreSQL failure, unexpected replay failure, signal abort, or broken baseline.

In `--format json` mode, `stdout` emits only valid JSON conforming to `RolloutCheckReport` (`reportSchemaVersion: "1"`). Diagnostics go to `stderr`.

---

## 4. Configuration Schema (`schemaVersion: "1"`)

Default file: `rollout-check.json`

- `postgres`: `{ image?: string, version?: string }` (mutually exclusive; defaults to `postgres:17-alpine`)
- `baseline`: `{ cwd?: string, migrate: CommandSpec, test?: CommandSpec }`
- `candidate`: `{ cwd?: string, migrate: CommandSpec, test?: CommandSpec }`
- `fixtures`: `string[]` (ordered `.sql` paths)
- `assertions`: `{ name, description?, sql | file, expect?: boolean, when?: "after-candidate" | "both" }[]`
- `timeouts`: `{ containerStartMs: 60000, migrateMs: 30000, testMs: 60000, assertionMs: 10000 }`
- `env`: `{ databaseUrlVar: "DATABASE_URL", passThrough: string[] }`
- `report`: `{ format: "text" | "json", includeSubprocessOutput: boolean }`

---

## 5. Report Schema (`reportSchemaVersion: "1"`)

Each report records:
- `reportSchemaVersion: "1"`
- `toolVersion`
- `startedAt`, `finishedAt`, `durationMs`
- `result`: `"COMPATIBLE" | "INCOMPATIBLE" | "MIGRATION_FAILED" | "INVALID_BASELINE" | "CONFIG_ERROR" | "INFRASTRUCTURE_ERROR"`
- `exitCode`: `0 | 1 | 2`
- `postgres`: `{ image, serverVersion? }`
- `stages`:
  - `baselineMigration`
  - `baselineApplication`
  - `candidateMigration`
  - `dataIntegrity`
  - `previousAppCompatibility`
  - `candidateAppCompatibility`
- `assertions`: array of `{ name, when, status, expected, actual?, durationMs, error? }`
- `errors`: normalized diagnostics with optional factual `postgresError: { sqlstate, condition?, message, detail?, table?, column?, constraint? }`
- `unverifiedAreas`: array of explicit gaps and scope disclaimers
