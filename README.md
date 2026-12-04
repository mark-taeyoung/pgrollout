# PG Rollout Check

**Test your PostgreSQL migrations before they break your running applications.**

`pg-rollout-check` is a local-first, Apache-2.0 TypeScript CLI and library that verifies PostgreSQL schema migrations against **real ephemeral PostgreSQL containers** across three isolated scenarios—catching backward-compatibility breaks, constraint failures on realistic fixtures, and data integrity regressions before deployment.

## What Problem Does This Solve?

During a rolling deployment (Kubernetes, ECS, Cloud Run, blue/green, or multi-instance VMs), schema migrations typically run **before** old application instances finish draining:

1. Migration runs on the shared PostgreSQL database.
2. **Previous application version** continues serving live requests against the newly migrated schema.
3. **Candidate application version** begins serving requests against the same database.

A migration and the new application can both pass unit/integration tests against an empty database or the new schema alone—and still break production the moment `ALTER TABLE orders RENAME COLUMN status TO state` commits while the previous release is still executing `SELECT status FROM orders`.

`pg-rollout-check` automates verification of all three stages inside isolated databases:

- **Scenario A — Baseline Verification**: Runs `baseline.migrate`, loads deterministic SQL fixtures, runs `baseline.test`, and evaluates any `when: "both"` assertions. If the baseline itself is broken, the run stops with `INVALID_BASELINE` (exit code `2`) rather than blaming the candidate migration.
- **Scenario B — Backward Compatibility**: In a fresh isolated database, replays `baseline.migrate` + fixtures, applies `candidate.migrate`, runs read-only SQL data integrity assertions, and executes `baseline.test` (the *previous* app) against the *candidate* schema.
- **Scenario C — Candidate Compatibility**: In another fresh isolated database, replays `baseline.migrate` + fixtures + `candidate.migrate`, then executes `candidate.test` (the *new* app).

When a migration or application test fails, `pg-rollout-check` reports factual PostgreSQL `SQLSTATE` error codes and condition names observed directly from PostgreSQL server logs and database wire errors.

```text
PG Rollout Check v0.1.0
Target: postgres:17-alpine (PostgreSQL 17.12)

Baseline migration                   PASS    (280ms)
Baseline application                 PASS    (210ms)
Candidate migration                  PASS    (214ms)
Data integrity                       PASS    (38ms)
Previous application compatibility   FAIL    (185ms)
Candidate application compatibility  PASS    (160ms)

Result: INCOMPATIBLE

Previous application test failed with exit code 1.
PostgreSQL error: undefined_column
SQLSTATE: 42703
```

## Why Not Just Use a Migration Linter?

Static migration linters (such as [Squawk](https://github.com/sbdchd/squawk), [pgfence](https://github.com/flvmnt/pgfence), or lock-tracing tools like [Eugene](https://github.com/kaaveland/eugene)) excel at inspecting DDL lock modes (`ACCESS EXCLUSIVE`, `SHARE`, `CREATE INDEX CONCURRENTLY`)—and we recommend pairing them with `pg-rollout-check`.

However, static SQL linters cannot tell you:
- Whether `baseline.test` (your currently running application) still reads and writes cleanly after `candidate.migrate` commits.
- Whether `ALTER TABLE ... ALTER COLUMN ... TYPE integer USING ...` or `SET NOT NULL` or `ADD CONSTRAINT ... UNIQUE` fails against your existing rows (`22P02`, `23502`, `23505`, `23503`).
- Whether your candidate migration silently dropped or corrupted domain rows required by your SQL assertions.

`pg-rollout-check` is ORM-agnostic, zero-cloud, zero-telemetry, requires no API keys or user accounts, and executes real PostgreSQL behavior rather than mocking or parsing SQL alone.

## Installation

```bash
npm install --save-dev pg-rollout-check
```

Or with `pnpm`:

```bash
pnpm add -D pg-rollout-check
```

### Prerequisites

- **Node.js**: `>=22.22.0` (required by `@testcontainers/postgresql`)
- **Docker**: A running Docker Engine, Docker Desktop, or Testcontainers-compatible container runtime (`docker info` must succeed).
  - Linux: ensure your user has access to `/var/run/docker.sock` (e.g., `docker` group).
  - macOS alternative runtimes (Colima, Podman, Rancher Desktop): see [Testcontainers supported runtimes](https://node.testcontainers.org/supported-container-runtimes/) and [docs/troubleshooting.md](./docs/troubleshooting.md).

### Tested Compatibility Matrix

The current release has been verified locally against:

- **Node.js**: `22.23.5`
- **PostgreSQL Docker images**: `postgres:16-alpine`, `postgres:17-alpine` (default), `postgres:18-alpine`
- **Example integrations**: Raw SQL (`pg` `8.23.1`), Prisma (`7.10.1` + `@prisma/adapter-pg`), Drizzle ORM (`0.45.4` + `drizzle-kit` `0.31.11`)

## Quick Start

1. Generate a starter `rollout-check.json`:

```bash
npx pg-rollout-check init
# Or pick an ORM preset:
npx pg-rollout-check init --template prisma
npx pg-rollout-check init --template drizzle
```

2. Validate configuration and file paths without starting a container:

```bash
npx pg-rollout-check validate
```

3. Run rollout verification:

```bash
npx pg-rollout-check run
npx pg-rollout-check run --config rollout-check.json
npx pg-rollout-check run --format json
npx pg-rollout-check --version
npx pg-rollout-check --help
```

## Configuration Example (`rollout-check.json`)

```json
{
  "$schema": "https://raw.githubusercontent.com/mark-taeyoung/pgrollout/main/schemas/rollout-check.schema.json",
  "schemaVersion": "1",
  "postgres": {
    "version": "17-alpine"
  },
  "baseline": {
    "cwd": "./baseline",
    "migrate": {
      "command": "node",
      "args": ["migrate.mjs"]
    },
    "test": {
      "command": "node",
      "args": ["test.mjs"]
    }
  },
  "candidate": {
    "cwd": "./candidate",
    "migrate": {
      "command": "node",
      "args": ["migrate.mjs"]
    },
    "test": {
      "command": "node",
      "args": ["test.mjs"]
    }
  },
  "fixtures": ["./fixtures/seed.sql"],
  "assertions": [
    {
      "name": "seeded-users-preserved",
      "description": "Verify seeded user count remains >= 2 after candidate migration.",
      "sql": "SELECT COUNT(*) >= 2 FROM users;",
      "expect": true,
      "when": "both"
    }
  ],
  "timeouts": {
    "containerStartMs": 60000,
    "migrateMs": 30000,
    "testMs": 60000,
    "assertionMs": 10000
  },
  "env": {
    "databaseUrlVar": "DATABASE_URL",
    "passThrough": []
  },
  "report": {
    "format": "text",
    "includeSubprocessOutput": false
  }
}
```

### Configuration Notes

- `postgres`: Specify either `version` (e.g., `"16-alpine"`, `"17-alpine"`, `"18-alpine"`) or `image` (full Docker image reference). Defaults to `postgres:17-alpine`.
- `command` & `args`: Executed with `shell: false` (no implicit shell interpolation).
- `fixtures`: Ordered `.sql` files loaded into each scenario after `baseline.migrate` and before `baseline.test` / `candidate.migrate`.
- `assertions`: Single-statement SQL queries executed inside `BEGIN TRANSACTION READ ONLY` that must return exactly one row and one boolean column (`TRUE`/`FALSE`). Use `"when": "both"` to also verify the baseline state before candidate migration runs.
- Path containment: All `cwd`, `fixtures`, and `assertions[].file` paths must reside inside the directory containing `rollout-check.json` unless `--allow-external-paths` is passed.

## Examples

Runnable standalone projects are included in [`examples/`](./examples/):

- **Raw SQL (`pg`)**: [`examples/raw-sql/`](./examples/raw-sql/README.md)
- **Prisma ORM 7 (`prisma migrate deploy` + `@prisma/adapter-pg`)**: [`examples/prisma/`](./examples/prisma/README.md)
- **Drizzle Kit (`drizzle-kit migrate` + `drizzle-orm`)**: [`examples/drizzle/`](./examples/drizzle/README.md)
- **GitHub Actions**: [`examples/github-actions/rollout-check.yml`](./examples/github-actions/rollout-check.yml)

### Prisma Snippet

```json
{
  "schemaVersion": "1",
  "baseline": {
    "cwd": "./baseline",
    "migrate": { "command": "npx", "args": ["prisma", "migrate", "deploy"] },
    "test": { "command": "node", "args": ["test.mjs"] }
  },
  "candidate": {
    "cwd": "./candidate",
    "migrate": { "command": "npx", "args": ["prisma", "migrate", "deploy"] },
    "test": { "command": "node", "args": ["test.mjs"] }
  },
  "fixtures": ["./fixtures/seed.sql"]
}
```

Remember that `candidate` must include the baseline migration files alongside new candidate migrations so Prisma's `_prisma_migrations` table records the baseline as already applied and runs only the new candidate migration(s).

### Drizzle Kit Snippet

```json
{
  "schemaVersion": "1",
  "baseline": {
    "cwd": "./baseline",
    "migrate": { "command": "npx", "args": ["drizzle-kit", "migrate"] },
    "test": { "command": "node", "args": ["test.mjs"] }
  },
  "candidate": {
    "cwd": "./candidate",
    "migrate": { "command": "npx", "args": ["drizzle-kit", "migrate"] },
    "test": { "command": "node", "args": ["test.mjs"] }
  },
  "fixtures": ["./fixtures/seed.sql"]
}
```

If your project uses an `.mjs` or non-default config file name (such as `drizzle.config.mjs`), pass `["drizzle-kit", "migrate", "--config", "drizzle.config.mjs"]`.

## CI Integration (GitHub Actions)

GitHub-hosted `ubuntu-latest` runners include Docker out of the box. Check out both the base branch (`baseline`) and PR head (`candidate`), then invoke `pg-rollout-check run --allow-external-paths`.

See [`examples/github-actions/rollout-check.yml`](./examples/github-actions/rollout-check.yml) for a complete workflow. Use `pull_request` (never `pull_request_target`) when checking pull requests from forks.

## Exit Codes

| Exit Code | Result | Meaning |
|---|---|---|
| `0` | `COMPATIBLE` | All configured verification stages passed. |
| `1` | `MIGRATION_FAILED` or `INCOMPATIBLE` | Baseline passed, and candidate migration, data integrity assertions, previous app tests, or candidate app tests failed. |
| `2` | `CONFIG_ERROR`, `INFRASTRUCTURE_ERROR`, or `INVALID_BASELINE` | Invalid configuration, Docker/PostgreSQL failure, signal abort, or already-broken baseline. |

In `--format json` mode, `stdout` contains only valid JSON (`reportSchemaVersion: "1"`), including when `CONFIG_ERROR` or `INFRASTRUCTURE_ERROR` occurs; diagnostic notices are printed to `stderr`.

## Security Model

Key safeguards built into `pg-rollout-check`:
- Ephemeral Testcontainers PostgreSQL instances only (never targets production databases; rejects reserved DB variable overrides in `command.env` and `env.passThrough`).
- Cryptographically random per-run credentials.
- Shell-less subprocess invocation (`shell: false`), allowlisted host environment inheritance, and POSIX process-group cleanup on timeout/`SIGINT`/`SIGTERM`.
- Path-traversal and symlink escape prevention by default.
- Automatic `SecretRedactor` scrubbing across reports and captured subprocess output.

**Important trust boundary**: Commands and SQL files configured in `rollout-check.json` run as trusted code on the host runner. Docker/Testcontainers does **not** sandbox untrusted test commands or malicious migration scripts. Read [docs/security-model.md](./docs/security-model.md) before configuring CI.

## Limitations

Passing `pg-rollout-check` verifies only the configured migrations, fixtures, assertions, and application tests against the selected PostgreSQL image. It does **not** guarantee complete production safety:

- **Test & fixture coverage**: Query paths not exercised by `baseline.test`/`candidate.test` and data edge cases absent from `fixtures` are not verified.
- **Assertion scope**: Only explicitly defined boolean SQL assertions are checked; silent semantic regressions without assertions are not automatically inferred.
- **Lock contention & scale**: Running against small fixture tables does not reproduce lock queues, long table rewrites, or autovacuum pressure on multi-million-row production tables. Pair with a static lock linter (e.g., Squawk or pgfence).
- **Cluster-global objects**: Scenarios A, B, and C use three isolated databases inside one ephemeral PostgreSQL container ([ADR-0001](./docs/adr/0001-scenario-isolation-strategy.md)). Cluster-global changes (`CREATE ROLE`, `ALTER SYSTEM`) are shared across scenarios.
- **Secret redaction**: `SecretRedactor` scrubs connection URIs, passwords, and common token patterns, but cannot guarantee 100% scrubbing of arbitrarily encoded secrets printed by user scripts.

## Troubleshooting

See [docs/troubleshooting.md](./docs/troubleshooting.md) for Docker socket setup, Colima/Podman tips, Prisma 7 / Drizzle Kit configuration pitfalls, assertion errors, and path containment errors.

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), and [PROJECT_SPEC.md](./PROJECT_SPEC.md).

Licensed under the [Apache License 2.0](./LICENSE).
