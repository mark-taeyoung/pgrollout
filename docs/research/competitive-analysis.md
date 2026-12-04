# Competitive Analysis & Ecosystem Research

Date: 2026-12-04

## 1. Package & Project Name Verification

Checked against the public npm registry (`https://registry.npmjs.org`) on 2026-12-04:

- `pg-rollout-check`: HTTP `404` (available)
- `pgrollout`: HTTP `404` (available)
- Related existing projects on GitHub/npm:
  - `pgroll` by Xata (`https://github.com/xataio/pgroll`): Go CLI for zero-downtime migration *execution* (Apache-2.0). Distinct from `pg-rollout-check`, which is a pre-deploy *verification harness* that tests existing migrations and application suites rather than replacing a project's migration runner.

Naming conclusion: **PG Rollout Check** (`pg-rollout-check` on npm) accurately conveys the tool's purpose ("check PostgreSQL migrations for rollout compatibility"), has no npm package collision, and clearly distinguishes itself from runtime migration executors such as `pgroll`.

---

## 2. Competitive Landscape Analysis

### 2.1 Squawk

- **Source**: <https://github.com/sbdchd/squawk>, <https://squawkhq.com/>
- **Core Features**: Static linter (~40 rules), SQL formatter, and language server for PostgreSQL migrations and SQL. Includes PR comment uploader (`upload-to-github`), VS Code extension, and WASM playground.
- **Verification Method**: Static parsing using a Rust CST/AST parser (based on `rust-analyzer`'s parser) against `.sql` files. Does not start PostgreSQL or run migrations against data.
- **Developer Experience**: Single binary / `npm install -g squawk-cli` / `pip install squawk-cli` / Docker / pre-commit. `.squawk.toml` config and inline `-- squawk-ignore` comments.
- **License**: Dual-licensed Apache-2.0 / MIT.
- **Pricing / Paid Features**: Free and open source.
- **Technical Limitations**:
  - Purely static analysis of SQL syntax trees; cannot detect constraint violations against realistic data (`NOT NULL`, `UNIQUE`, `FOREIGN KEY`, type casts).
  - Cannot run ORM-specific TypeScript migration scripts or verify whether the *previous* and *candidate* application binaries/tests actually continue working against the migrated schema.
  - Cannot detect behavioral data regressions (e.g., silent row loss, mismatched backfill values).
- **Overlap & Differentiation**: Minimal overlap. Squawk lints DDL syntax and lock patterns; `pg-rollout-check` executes migrations + fixtures + read-only integrity assertions + previous & candidate application test suites against real PostgreSQL. They are complementary.

### 2.2 pgfence

- **Source**: <https://github.com/flvmnt/pgfence>, <https://pgfence.com/>
- **Core Features**: TypeScript CLI & LSP analyzing PostgreSQL DDL lock modes, risk scoring (optionally scaled by table size via `--db-url` or `--stats-file`), policy checks (e.g., `lock_timeout`, `statement_timeout`), and expand/contract rewrite recipes. Ships extractors for Prisma, TypeORM, Knex, Drizzle, Kysely, and Sequelize.
- **Verification Method**: Static DDL analysis using PostgreSQL parser, with optional read of `pg_stat_user_tables` for table-row-count risk weighting.
- **Developer Experience**: TypeScript / npm (`@flvmnt/pgfence`), SARIF & GitHub PR output, VS Code extension. Sends opt-out anonymous usage telemetry by default (requires `PGFENCE_TELEMETRY=0` or `DO_NOT_TRACK=1` to disable).
- **License**: MIT for CLI/LSP/GitHub Action (`flvmnt/pgfence`).
- **Pricing / Paid Features**: CLI is free; **pgfence Cloud** is a paid/hosted PR gate preventing local comment-suppression bypasses.
- **Technical Limitations** (documented in `flvmnt/pgfence` README):
  - Explicit static analysis limits: dynamic SQL, template literals, `DO $$ ... $$` PL/pgSQL blocks, and DDL inside `CREATE FUNCTION` bodies are unsupported.
  - Explicitly states: *"Non-migration SQL: arbitrary application queries, not just DDL"* are not analyzed.
  - Does not execute migrations, load fixture data, enforce domain data integrity assertions, or execute old/new application code.
- **Overlap & Differentiation**: `pgfence` is a static DDL safety/lock linter for Node/TS ORMs; `pg-rollout-check` is a runtime behavioral rollout verifier with zero telemetry by default, zero cloud gate, and actual old-app vs. new-app execution against real PostgreSQL.

### 2.3 Atlas (Ariga)

- **Source**: <https://atlasgo.io/community-edition>, <https://atlasgo.io/features>, <https://atlasgo.io/pricing>
- **Core Features**: Go-based schema-as-code platform supporting declarative (HCL/SQL/ORM) and versioned migrations, linting, testing framework (`schema test`, `migrate test`), drift detection, and schema monitoring.
- **Verification Method**: Executes against a dev database (`--dev-url`) or Docker dev DB and runs Atlas's HCL/SQL test framework (`schema test` / `migrate test`), plus static migration linting analyzers.
- **Developer Experience**: Single Go binary (`atlas`), HCL configuration (`atlas.hcl`), integrates with GitHub Actions (`ariga/setup-atlas`).
- **License & Pricing / Paid Features**:
  - **Open-core split**: Community Edition is Apache-2.0, while Standard Atlas is proprietary under the Atlas MSA.
  - According to <https://atlasgo.io/community-edition>, Community Edition **excludes**: `migrate lint`, `migrate test`, `schema test`, pre-migration checks, hooks, views, triggers, functions, materialized views, RLS, partitions, `ariga/setup-atlas` GitHub Action, and IDE plugins.
  - Those features require **Atlas Pro** (`atlas login`, 30-day free trial then paid at \$9/seat/month and up, plus Atlas Schema Monitoring at \$39/month per monitored database).
- **Technical Limitations**:
  - Testing and linting require proprietary login/licensing rather than pure local-first open source.
  - Tests are authored inside Atlas's custom SQL/HCL testing DSL rather than running your existing previous and candidate application test suites side-by-side against isolated migrated databases.
  - Primarily geared toward adopting Atlas as the schema management engine.
- **Overlap & Differentiation**: `pg-rollout-check` keeps 100% of verification, linting/testing, assertions, and CI integration fully Apache-2.0, local-first, offline-capable (once container image is cached), with zero `login` or account requirement, and tests *actual existing application test commands* across rolling deployment states.

### 2.4 Proofline

- **Source**: <https://proofline.sh/learn/database-migration-review/>, <https://proofline.sh/pricing/>
- **Core Features**: Commercial AI code-review and deploy-verification platform ("Kian" runtime model). Analyzes pull requests, deployment configs (ECS, Cloud Run, Terraform), and RDS control-plane settings to flag rolling-deployment breaking migrations and rollback boundaries.
- **Verification Method**: LLM-driven code/diff/control-plane analysis (BYOK or hosted credits, optional verification VMs). Documentation explicitly states: *"Proofline does not connect to your database or read its rows."*
- **Developer Experience**: GitHub App integration, Slack, BYOK (Anthropic, OpenAI, Gemini) or hosted credits.
- **License**: Proprietary SaaS.
- **Pricing / Paid Features**: One month free for OSS/new orgs, BYOK capped (50 PRs/mo private, plus separate verification VM credits), paid Starter/Team/Business/Enterprise tiers.
- **Technical Limitations**:
  - Requires external SaaS / GitHub App + LLM API keys; non-deterministic AI reasoning rather than deterministic database execution.
  - Cannot run migrations against real fixture rows, evaluate SQL data integrity assertions, or execute old/new application suites against PostgreSQL.
- **Overlap & Differentiation**: Proofline addresses the same rolling-deployment compatibility problem conceptually, but via cloud AI review without touching a database. `pg-rollout-check` provides deterministic, zero-API-key, local-first proof by actually executing migrations and both application versions against real PostgreSQL.

### 2.5 Eugene

- **Source**: <https://github.com/kaaveland/eugene>, <https://kaveland.no/eugene/>
- **Core Features**: Rust CLI with `lint` (static tree-sitter/pg parser) and `trace` (runs migration SQL inside a transaction against PostgreSQL and inspects `pg_locks`, then rolls back). Reports lock modes and 15 rules (`E1`–`E11`, `E15`, `W12`–`W14`).
- **License / Pricing**: MIT, free and open source.
- **Technical Limitations**: Focuses on DDL lock safety and lock-queue hints; cannot test ORM migration CLI commands, domain fixture data across rolling deployments, read-only integrity assertions, or old/new application test compatibility.
- **Overlap & Differentiation**: Complementary. Eugene inspects PostgreSQL locks held during DDL; `pg-rollout-check` validates behavioral backward/forward application compatibility and data integrity across Scenarios A, B, and C.

### 2.6 pgroll (Xata)

- **Source**: <https://github.com/xataio/pgroll>, <https://pgroll.com/docs/latest>
- **Core Features**: Go CLI for zero-downtime, reversible PostgreSQL migrations using versioned schemas (views + backfill triggers) so old and new schema versions coexist (`start` / `complete` / `rollback`).
- **License / Pricing**: Apache-2.0, free and open source.
- **Technical Limitations**: Requires migrating to `pgroll`'s JSON/YAML migration format and runtime schema-view architecture; it is a migration *executor*, not a verification harness for projects using Prisma, Drizzle, Flyway, or raw SQL.
- **Overlap & Differentiation**: Minimal overlap; `pgroll` executes migrations in production, while `pg-rollout-check` verifies migrations in CI/local environments regardless of migration tool.

### 2.7 pgTAP

- **Source**: <https://github.com/theory/pgtap/>, <https://pgtap.org/>
- **Core Features**: PostgreSQL extension written in PL/pgSQL providing TAP-emitting unit test assertions for database schema objects, functions, triggers, and RLS policies.
- **License / Pricing**: PostgreSQL License, free and open source.
- **Technical Limitations**: Requires compiling/installing `pgtap` into the PostgreSQL server; operates solely inside SQL and cannot run external Node/Python/Go application test suites representing previous and candidate deployments.

### 2.8 ORM Migration Tools (Prisma Migrate & Drizzle Kit)

- **Prisma Migrate** (`prisma@7.10.1`, Apache-2.0, <https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference>): Uses `prisma.config.ts` and `prisma migrate deploy` to apply ordered `migration.sql` files. Provides shadow-database drift detection in `migrate dev`, but does not test whether the *previous* deployed application release still works after `candidate` migrations are applied.
- **Drizzle Kit** (`drizzle-kit@0.31.11`, Apache-2.0, <https://orm.drizzle.team/docs/drizzle-kit-migrate>): Uses `drizzle.config.ts` and `drizzle-kit migrate` to execute generated `.sql` files and track `_drizzle_migrations`. Does not verify fixture constraints, behavioral integrity, or previous-application backward compatibility.

---

## 3. Infrastructure & Runtime Technology Choices

1. **PostgreSQL Supported Versions**:
   - Per PostgreSQL Versioning Policy (<https://www.postgresql.org/support/versioning/>), as of November 2026:
     - PostgreSQL 19 (19.0 released Nov 19, 2026, supported until Nov 2031)
     - PostgreSQL 18 (18.7, supported)
     - PostgreSQL 17 (17.12, supported)
     - PostgreSQL 16 (16.16, supported)
     - PostgreSQL 15 (15.20, supported)
     - PostgreSQL 14 reached EOL in Nov 2026 (14.25).
   - Verified official Docker Hub Alpine tags (`postgres:16-alpine`, `postgres:17-alpine`, `postgres:18-alpine`, `postgres:19-alpine` all return HTTP `200`).
   - Default image selected: `postgres:17-alpine` (widely deployed LTS-era production standard; users can select any supported tag or custom image like `pgvector/pgvector:pg17`).

2. **Testcontainers for Node.js**:
   - `@testcontainers/postgresql@12.2.2` (`testcontainers@12.2.2`, MIT) requires Node.js `>=22.22.0` (`v22.23.5` installed in environment).
   - Provides `PostgreSqlContainer`, `getConnectionUri()`, `getHost()`, `getPort()`, `logs()`, and Ryuk-backed container cleanup.

3. **PostgreSQL Client Library**:
   - `pg@8.23.1` + `@types/pg@8.23.1` (MIT): battle-tested pure-JS PostgreSQL client supporting Node 18–24+, direct `DatabaseError` `code` (`SQLSTATE`), `detail`, `table`, `column`, `constraint` extraction, and PostgreSQL 8–19 compatibility.

4. **CLI, Validation & Toolchain**:
   - `commander@15.1.0` (MIT, zero transitive dependencies, Node `>=22.12.0`).
   - `zod@4.6.7` (MIT, zero transitive dependencies) for strict schema validation.
   - `typescript@~5.9.3` (pinned `<6.1.0` for full compatibility with `typescript-eslint@8.74.0` + `eslint@10.16.0`), `vitest@5.1.2`.

---

## 4. Differentiation Summary & Product Positioning

| Tool | Model | Runtime PG | Tests Old App vs New Schema | Data Integrity Assertions | ORM-Agnostic | Pure OSS / Zero Account |
|---|---|---|---|---|---|---|
| **Squawk** | Static CST linter | No | No | No | SQL only | Yes (Apache/MIT) |
| **pgfence** | Static lock analyzer | Optional stats only | No | No | Multi-ORM extractors | CLI MIT / Cloud paid / Telemetry opt-out |
| **Atlas Community** | Schema diff/apply | Dev DB | No | Pro only | Own HCL/SQL | Core Apache / Test & Lint Pro |
| **Proofline** | Cloud AI review | No (control plane only) | Heuristic LLM | No | Git diffs | Proprietary SaaS |
| **Eugene** | Lock tracer | Yes (locks only) | No | No | SQL only | Yes (MIT) |
| **pgroll** | Runtime executor | Production DB | Runtime views | No | JSON/YAML | Yes (Apache-2.0) |
| **PG Rollout Check** | **3-Scenario behavioral harness** | **Yes (isolated DBs)** | **Yes (Scenario B)** | **Yes (read-only SQL)** | **Yes (command-based)** | **Yes (Apache-2.0, zero cloud/telemetry)** |

**Conclusion**: There is a clear, unfilled gap for a **100% Apache-2.0, local-first, deterministic, ORM-agnostic verification harness** that exercises actual migrations, deterministic fixtures, read-only SQL assertions, and *both* the previous and candidate application test suites inside isolated PostgreSQL databases—and extracts factual PostgreSQL `SQLSTATE` error codes when anything breaks.
