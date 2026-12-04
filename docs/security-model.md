# Security Model

`pg-rollout-check` orchestrates ephemeral PostgreSQL containers, executes SQL files, and runs user-configured migration and test commands. Because it handles database credentials and spawns subprocesses, security boundaries are part of the core design.

## 1. Execution Trust Model (Important)

- **Configured commands and SQL files are trusted code.**
  `pg-rollout-check` is a verification harness that runs commands and SQL scripts supplied in `rollout-check.json`. Running `pg-rollout-check` against an untrusted repository, untrusted `rollout-check.json`, untrusted SQL migrations/fixtures, or untrusted test scripts executes arbitrary code on the host runner.
- **Containers are NOT a sandbox for untrusted commands.**
  While PostgreSQL itself runs inside a Docker container via Testcontainers, migration commands (`prisma`, `drizzle-kit`, scripts) and application test suites execute as host subprocesses. Using Docker or Testcontainers does **not** sandbox malicious commands or untrusted repository code.
- **CI guidance for pull requests**:
  - Do **not** run `pg-rollout-check` inside privileged workflows triggered by `pull_request_target` on untrusted forks.
  - Use standard unprivileged `pull_request` workflows without production secrets or write tokens.
  - Never auto-execute `rollout-check.json` files without review.

## 2. Database Target Protection

- **No production database connectivity**: `pg-rollout-check` never connects to an existing database URL from your environment or config. It always provisions a fresh, ephemeral PostgreSQL container and isolated per-scenario databases (`pgrc_a_*`, `pgrc_b_*`, `pgrc_c_*`).
- **No production data required**: Verification operates exclusively on deterministic synthetic fixtures defined in the repository.
- **Forced connection override**: Configuration validation rejects `command.env` overrides for `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, and the configured `env.databaseUrlVar`. At runtime, ephemeral container connection variables are applied last so they always take precedence over host or command variables.
- **Ephemeral credentials**: Each container run generates a random username (`pgrc_<hex>`) and cryptographically random password (`crypto.randomBytes(24).toString("base64url")`).

## 3. Network Exposure & Container Lifecycle

- `@testcontainers/postgresql` binds container port `5432` to a dynamically allocated ephemeral host port on the Docker host (on Linux Docker Engine, Docker's default port publishing binds `0.0.0.0:<ephemeral_port>` / `:::<ephemeral_port>` unless constrained at the Docker daemon level). Keep host firewalls closed or bind Docker's default bridge appropriately on shared hosts.
- Only port `5432` is exposed; no extra ports or bind mounts of host secrets are created.
- Containers are stopped and removed (`remove: true`, `removeVolumes: true`) in `finally` blocks across success, verification failure, infrastructure failure, command timeouts, and `SIGINT`/`SIGTERM` interrupts, backed by Testcontainers' Ryuk reaper when enabled.

## 4. Subprocess Hardening

- **No shell interpolation**: Commands are spawned using `child_process.spawn(command, args, { shell: false })`. Arguments are passed verbatim without shell parsing, preventing shell command injection via argument strings.
- **Minimal environment inheritance**: Subprocesses do **not** inherit the full host `process.env`. Only an explicit safe baseline (`PATH`, `HOME`, `TMPDIR`, `TEMP`, `TMP`, `LANG`, `LC_ALL`, `TERM`, `TZ`, `NODE_ENV`), explicitly configured `env.passThrough` names, per-command `env`, `CI=true`, `PGROLLOUT_SCENARIO`, and injected ephemeral DB vars are passed.
- **Bounded output & timeout enforcement**: Subprocess stdout/stderr capture is memory-bounded (256 KiB per stream) to prevent out-of-memory exhaustion, and commands exceeding `timeoutMs` receive `SIGTERM` (sent to the entire detached POSIX process group) followed by `SIGKILL` after a 2-second grace period.

## 5. Path Traversal & File Containment

- All paths in `rollout-check.json` (`baseline.cwd`, `candidate.cwd`, command `cwd`, `fixtures`, `assertions[].file`) are resolved relative to the config directory and canonicalized using `fs.realpathSync`.
- By default, any path resolving outside the directory containing `rollout-check.json` (including via `..` traversal or symlinks) is rejected during configuration validation.
- Multi-package repositories referencing sibling directories outside the config directory must explicitly opt in via `--allow-external-paths`.

## 6. Secret Redaction & Output Controls

- `SecretRedactor` registers the ephemeral password, URL-encoded password, and full connection URIs and scrubs them from reports, PostgreSQL log observer lines, and captured subprocess output, along with generic PostgreSQL credential URIs (`postgres(ql)://user:pass@host`), `Bearer <token>`, and `password=...` patterns.
- Raw subprocess stdout/stderr is omitted from default reports (`includeSubprocessOutput: false`) and shown only when requested via `--verbose` or config.
- **Honest limitation**: Automated redaction reduces accidental secret exposure, but **cannot guarantee 100% scrubbing** of arbitrarily formatted sensitive values emitted by custom user test scripts or third-party tools (for example, base64-encoded secrets or custom diagnostic logs). Do not store real secrets in fixtures or print host credentials in test scripts.

## 7. Read-Only Assertion Execution

- Data integrity assertions execute inside `BEGIN TRANSACTION READ ONLY` with `SET LOCAL statement_timeout`, followed by `ROLLBACK` in a `finally` block. Any accidental write statement inside an assertion fails with PostgreSQL `SQLSTATE 25006` (`read_only_sql_transaction`).
- **Caveat**: If a user configures a PostgreSQL image/user with superuser privileges (standard inside the official `postgres` Docker image), `READ ONLY` transactions block DML/DDL writes directly in that transaction, though functions explicitly designed to bypass restrictions via `dblink` or procedural side-effects are outside the assertion guarantee (assertions are trusted repository SQL).
