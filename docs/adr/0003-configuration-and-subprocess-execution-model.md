# ADR-0003: Configuration Schema and Safe Subprocess Execution Model

- Status: Accepted
- Date: 2026-12-04

## Context

`pg-rollout-check` reads a declarative configuration file (`rollout-check.json`) and executes user-specified migration and test commands along with SQL fixtures and assertions. Because external commands and file paths can be misconfigured or abused in CI pipelines, we must choose a configuration format and subprocess execution boundary that prioritize determinism, security, and maintainability.

## Decision

1. **Strict Declarative JSON (`rollout-check.json`, `schemaVersion: "1"`)**:
   - Validate all configuration files with strict Zod object schemas (`z.strictObject`), rejecting unknown properties, invalid types, mutually exclusive field conflicts (`postgres.image` vs `postgres.version`, `assertion.sql` vs `assertion.file`), duplicate assertion names, and missing files/working directories before launching Docker.
   - Ship a matching JSON Schema (`schemas/rollout-check.schema.json`) for IDE validation without executing arbitrary JS/TS config code at load time.

2. **Explicit Executable + Arguments Array (No Shell by Default)**:
   - Every command specification requires `{ "command": string, "args": string[] }`.
   - Subprocesses are launched via `child_process.spawn(command, args, { shell: false, ... })` inside a detached process group (on POSIX) for clean timeout/signal group termination.
   - Shell interpolation (`sh -c`) is never used implicitly by the tool. If a user genuinely requires shell features, they can explicitly invoke `["sh", "-c", "..."]` in their trusted config, making the security boundary explicit.

3. **Allowlisted Environment Inheritance & Database Variable Precedence**:
   - Subprocesses do **not** inherit arbitrary host environment variables (`process.env`) such as `AWS_SECRET_ACCESS_KEY`, `GITHUB_TOKEN`, or `OPENAI_API_KEY`.
   - Only safe baseline runtime variables (`PATH`, `HOME`, `TMPDIR`, `TEMP`, `TMP`, `LANG`, `LC_ALL`, `TERM`, `TZ`, `NODE_ENV`) plus explicitly declared `env.passThrough` keys and per-command `env` entries are provided.
   - Database connection variables (`DATABASE_URL` or custom `env.databaseUrlVar`, plus `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`) are injected **last** so user configuration cannot override or redirect execution toward a non-ephemeral or production database. Config validation rejects any command `env` key attempting to set reserved database connection variables.

4. **Path Traversal Containment**:
   - All resolved working directories, fixture files, and assertion files are canonicalized via `fs.realpathSync` and required to reside within the canonicalized directory containing `rollout-check.json` unless `--allow-external-paths` is explicitly passed.

## Consequences

- Prevents accidental leakage of sensitive CI secrets to test subprocesses.
- Prevents accidental execution of migrations against production databases via inherited `DATABASE_URL`.
- Monorepo users referencing sibling directories outside the config folder must pass `--allow-external-paths` (or place `rollout-check.json` at the repo root).
