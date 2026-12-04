# Troubleshooting

## 1. Docker Daemon / Container Runtime Issues

### Error: `Could not find a working container runtime strategy`
- Ensure Docker Engine or Docker Desktop is running (`docker info`).
- On Linux, verify your user is in the `docker` group (`sudo usermod -aG docker "$USER"`, then re-login) or `DOCKER_HOST` points to your active socket.

### macOS Alternative Runtimes (Colima / Podman / Rancher Desktop)
- Refer to the [Testcontainers Node.js supported container runtimes guide](https://node.testcontainers.org/supported-container-runtimes/).
- On Colima, IPv6 localhost resolution can sometimes fail against forwarded ports; pass `NODE_OPTIONS=--dns-result-order=ipv4first` via `env.passThrough` or disable IPv6 if needed.

### First-Run Startup Timeout
- The default `timeouts.containerStartMs` is `60000` (60s). Pulling `postgres:17-alpine` over a slow network for the first time may exceed 60s.
- Increase `timeouts.containerStartMs` (up to `600000`) or pre-pull the image with `docker pull postgres:17-alpine`.

## 2. Configuration & Path Containment Errors

### `Path containment violation`
- By default, all paths (`cwd`, `fixtures`, `assertions[].file`) must resolve inside the directory containing `rollout-check.json`.
- If you keep `rollout-check.json` inside a subfolder and reference sibling directories (for example in a monorepo or CI dual-checkout), either place `rollout-check.json` at the shared root or pass `--allow-external-paths`.

### `Cannot set reserved PostgreSQL environment variable`
- `pg-rollout-check` prohibits setting `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, or `env.databaseUrlVar` inside `command.env` or `env.passThrough`.
- This prevents accidental migration runs against a non-ephemeral or production database.

## 3. ORM-Specific Issues

### Prisma 7 (`prisma.config.ts` / `prisma.config.mjs`)
- Prisma 7 reads the datasource URL from `prisma.config.*` rather than `schema.prisma`. Ensure your Prisma config reads `process.env.DATABASE_URL` (or your configured `env.databaseUrlVar`).
- Ensure `candidate` includes the full `prisma/migrations/` directory history (identical baseline migration folders + new candidate migrations) so `prisma migrate deploy` recognizes baseline migrations in `_prisma_migrations` and runs only the new migration(s).
- Run `prisma generate` for both `baseline` and `candidate` before running tests if each revision has its own generated client.

### Drizzle Kit (`drizzle-kit migrate`)
- Ensure `drizzle.config.*` configures `dbCredentials.url: process.env.DATABASE_URL ?? ""`.
- If you use `.mjs` or a non-default config filename (for example `drizzle.config.mjs`), pass `--config drizzle.config.mjs` explicitly in `args`, because `drizzle-kit` only auto-discovers default `.ts`/`.js`/`.json` names.
- Include the baseline migrations + `meta/_journal.json` entries alongside the new candidate SQL migrations inside `candidate`'s Drizzle output folder so `drizzle-kit migrate` applies only pending migrations on Scenario B.

## 4. Data Integrity Assertion Errors

### `Assertion must return exactly 1 row and 1 column`
- Each SQL assertion must execute a single SQL statement returning a single boolean column (`TRUE` or `FALSE`), for example:
  `SELECT COUNT(*) >= 1 FROM users;`
- Multi-statement SQL strings or queries returning `COUNT(*)` (integer/bigint) instead of a boolean expression are rejected explicitly.

### `read_only_sql_transaction` (`SQLSTATE: 25006`)
- Assertions run inside `BEGIN TRANSACTION READ ONLY`. Any `INSERT`, `UPDATE`, `DELETE`, or DDL inside an assertion is rejected by PostgreSQL.

## 5. Missing Subprocess Environment Variables

- `pg-rollout-check` isolates child processes from arbitrary host environment variables.
- If your test runner needs specific non-DB variables (for example `APP_ENV`, `TZ`, `STRIPE_MOCK_MODE`), list their names under `env.passThrough` or set them in `command.env`.
