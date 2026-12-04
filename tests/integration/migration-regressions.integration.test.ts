import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/loader.js";
import { runRolloutCheck } from "../../src/engine/runner.js";
import { createScenarioProject } from "./helpers.js";

describe("migration regression scenarios against real PostgreSQL", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  const baseSchema = `
    CREATE TABLE users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      full_name TEXT NOT NULL
    );
    CREATE TABLE orders (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      total_cents INTEGER NOT NULL
    );
  `;

  const baseSeed = `
    INSERT INTO users (id, email, full_name) VALUES
      (1, 'alice@example.com', 'Alice Example'),
      (2, 'bob@example.com', 'Bob Example');
    SELECT setval(pg_get_serial_sequence('users', 'id'), 2);
    INSERT INTO orders (id, user_id, total_cents) VALUES
      (10, 1, 1500),
      (11, 2, 2500);
    SELECT setval(pg_get_serial_sequence('orders', 'id'), 11);
  `;

  const baseAppTest = `
    import assert from "node:assert/strict";
    import { Client } from "pg";
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      const r = await c.query("SELECT id, email, full_name FROM users ORDER BY id");
      assert.ok(r.rows.length >= 2);
      assert.equal(r.rows[0].full_name, "Alice Example");
      await c.query("INSERT INTO users (email, full_name) VALUES ('old-writer@example.com', 'Old Writer')");
    } finally {
      await c.end();
    }
  `;

  it("1. passes a safe nullable column addition", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users ADD COLUMN nickname TEXT;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          const r = await c.query("SELECT id, full_name, nickname FROM users ORDER BY id");
          assert.equal(r.rows[0].full_name, "Alice Example");
          assert.equal(r.rows[0].nickname, null);
        } finally {
          await c.end();
        }
      `,
      assertions: [
        { name: "users-preserved", sql: "SELECT COUNT(*) >= 2 FROM users;", when: "both" },
      ],
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("COMPATIBLE");
    expect(report.exitCode).toBe(0);
    expect(report.stages.baselineMigration.status).toBe("PASS");
    expect(report.stages.baselineApplication.status).toBe("PASS");
    expect(report.stages.candidateMigration.status).toBe("PASS");
    expect(report.stages.dataIntegrity.status).toBe("PASS");
    expect(report.stages.previousAppCompatibility.status).toBe("PASS");
    expect(report.stages.candidateAppCompatibility.status).toBe("PASS");
  });

  it("2. detects column removal breaking the previous application with SQLSTATE 42703", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users DROP COLUMN full_name;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          const r = await c.query("SELECT id, email FROM users ORDER BY id");
          assert.equal(r.rows.length, 2);
        } finally {
          await c.end();
        }
      `,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("INCOMPATIBLE");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateMigration.status).toBe("PASS");
    expect(report.stages.previousAppCompatibility.status).toBe("FAIL");
    expect(report.stages.candidateAppCompatibility.status).toBe("PASS");
    expect(report.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42703");
    expect(report.stages.previousAppCompatibility.postgresError?.condition).toBe(
      "undefined_column",
    );
  });

  it("3. detects column rename breaking the previous application with SQLSTATE 42703", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users RENAME COLUMN full_name TO display_name;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          const r = await c.query("SELECT id, display_name FROM users ORDER BY id");
          assert.equal(r.rows[0].display_name, "Alice Example");
        } finally {
          await c.end();
        }
      `,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("INCOMPATIBLE");
    expect(report.exitCode).toBe(1);
    expect(report.stages.previousAppCompatibility.status).toBe("FAIL");
    expect(report.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42703");
    expect(report.stages.candidateAppCompatibility.status).toBe("PASS");
  });

  it("4. detects table rename breaking the previous application with SQLSTATE 42P01", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users RENAME TO accounts;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          const r = await c.query("SELECT id, full_name FROM accounts ORDER BY id");
          assert.equal(r.rows.length, 2);
        } finally {
          await c.end();
        }
      `,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("INCOMPATIBLE");
    expect(report.exitCode).toBe(1);
    expect(report.stages.previousAppCompatibility.status).toBe("FAIL");
    expect(report.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42P01");
    expect(report.stages.previousAppCompatibility.postgresError?.condition).toBe(
      "undefined_table",
    );
    expect(report.stages.candidateAppCompatibility.status).toBe("PASS");
  });

  it("5. detects incompatible data type conversion against existing rows (SQLSTATE 22P02)", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE items (id SERIAL PRIMARY KEY, code TEXT NOT NULL);",
      candidateMigrateSql: "ALTER TABLE items ALTER COLUMN code TYPE INTEGER USING code::integer;",
      fixtureSql: "INSERT INTO items (code) VALUES ('ABC-123');",
      baselineTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          const r = await c.query("SELECT code FROM items");
          assert.equal(r.rows[0].code, "ABC-123");
        } finally {
          await c.end();
        }
      `,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("MIGRATION_FAILED");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateMigration.status).toBe("FAIL");
    expect(report.stages.candidateMigration.postgresError?.sqlstate).toBe("22P02");
    expect(report.stages.candidateMigration.postgresError?.condition).toBe(
      "invalid_text_representation",
    );
  });

  it("6. detects NOT NULL constraint violation on existing NULL data (SQLSTATE 23502)", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE profiles (id SERIAL PRIMARY KEY, bio TEXT);",
      candidateMigrateSql: "ALTER TABLE profiles ALTER COLUMN bio SET NOT NULL;",
      fixtureSql: "INSERT INTO profiles (bio) VALUES (NULL);",
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("MIGRATION_FAILED");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateMigration.status).toBe("FAIL");
    expect(report.stages.candidateMigration.postgresError?.sqlstate).toBe("23502");
    expect(report.stages.candidateMigration.postgresError?.condition).toBe(
      "not_null_violation",
    );
  });

  it("7. detects UNIQUE constraint violation on duplicate fixture rows (SQLSTATE 23505)", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE accounts (id SERIAL PRIMARY KEY, slug TEXT NOT NULL);",
      candidateMigrateSql:
        "ALTER TABLE accounts ADD CONSTRAINT accounts_slug_unique UNIQUE (slug);",
      fixtureSql: "INSERT INTO accounts (slug) VALUES ('dup'), ('dup');",
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("MIGRATION_FAILED");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateMigration.status).toBe("FAIL");
    expect(report.stages.candidateMigration.postgresError?.sqlstate).toBe("23505");
    expect(report.stages.candidateMigration.postgresError?.condition).toBe("unique_violation");
  });

  it("8. detects FOREIGN KEY constraint violation on orphan fixture rows (SQLSTATE 23503)", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql:
        "ALTER TABLE orders ADD CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id);",
      fixtureSql: `${baseSeed}\nINSERT INTO orders (id, user_id, total_cents) VALUES (999, 99999, 500);`,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("MIGRATION_FAILED");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateMigration.status).toBe("FAIL");
    expect(report.stages.candidateMigration.postgresError?.sqlstate).toBe("23503");
    expect(report.stages.candidateMigration.postgresError?.condition).toBe(
      "foreign_key_violation",
    );
  });

  it("9. detects data loss via custom integrity assertions and enforces read-only assertion transactions", async () => {
    const dataLossSetup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "DELETE FROM orders WHERE total_cents > 2000;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      assertions: [
        {
          name: "orders-sum-unchanged",
          sql: "SELECT COALESCE(SUM(total_cents), 0) = 4000 FROM orders;",
          expect: true,
          when: "both",
        },
        {
          name: "read-only-write-blocked",
          sql: "DELETE FROM orders;",
          expect: true,
          when: "after-candidate",
        },
      ],
    });
    tempDirs.push(dataLossSetup.rootDir);

    const report = await runRolloutCheck(loadConfig(dataLossSetup.configPath));
    expect(report.result).toBe("INCOMPATIBLE");
    expect(report.exitCode).toBe(1);
    expect(report.stages.dataIntegrity.status).toBe("FAIL");

    const sumAssertion = report.assertions.find((a) => a.name === "orders-sum-unchanged");
    expect(sumAssertion?.status).toBe("FAIL");
    expect(sumAssertion?.actual).toBe(false);

    const roAssertion = report.assertions.find((a) => a.name === "read-only-write-blocked");
    expect(roAssertion?.status).toBe("FAIL");
    expect(roAssertion?.postgresError?.sqlstate).toBe("25006");
    expect(roAssertion?.postgresError?.condition).toBe("read_only_sql_transaction");
  });

  it("10. passes safe expand-and-contract step keeping old and new columns synchronized", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: `
        ALTER TABLE users ADD COLUMN display_name TEXT;
        UPDATE users SET display_name = full_name WHERE display_name IS NULL;
      `,
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          const r = await c.query("SELECT id, full_name, display_name FROM users ORDER BY id");
          assert.equal(r.rows[0].display_name, "Alice Example");
          await c.query(
            "INSERT INTO users (email, full_name, display_name) VALUES ('new-writer@example.com', 'New Writer', 'New Writer')"
          );
        } finally {
          await c.end();
        }
      `,
      assertions: [
        {
          name: "backfilled-display-name",
          sql: "SELECT COUNT(*) = 0 FROM users WHERE display_name IS DISTINCT FROM full_name;",
          when: "after-candidate",
        },
      ],
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("COMPATIBLE");
    expect(report.exitCode).toBe(0);
    expect(report.stages.dataIntegrity.status).toBe("PASS");
    expect(report.stages.previousAppCompatibility.status).toBe("PASS");
    expect(report.stages.candidateAppCompatibility.status).toBe("PASS");
  });

  it("11. classifies migration SQL syntax failure as MIGRATION_FAILED (exit 1) with SQLSTATE 42601", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users ADD COLUMN ;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("MIGRATION_FAILED");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateMigration.status).toBe("FAIL");
    expect(report.stages.candidateMigration.postgresError?.sqlstate).toBe("42601");
    expect(report.stages.dataIntegrity.status).toBe("SKIPPED");
    expect(report.stages.previousAppCompatibility.status).toBe("SKIPPED");
    expect(report.stages.candidateAppCompatibility.status).toBe("SKIPPED");
  });

  it("12. classifies baseline application failure as INVALID_BASELINE (exit 2) and skips B/C", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users ADD COLUMN nickname TEXT;",
      fixtureSql: baseSeed,
      baselineTestJs: `
        console.error("Baseline unit assertion broken before migration");
        process.exit(1);
      `,
      candidateTestJs: `console.log("should not run");`,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("INVALID_BASELINE");
    expect(report.exitCode).toBe(2);
    expect(report.stages.baselineApplication.status).toBe("FAIL");
    expect(report.stages.candidateMigration.status).toBe("SKIPPED");
    expect(report.stages.previousAppCompatibility.status).toBe("SKIPPED");
    expect(report.stages.candidateAppCompatibility.status).toBe("SKIPPED");
  });

  it("13-14. detects candidate app failure independently while previous app passes", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: baseSchema,
      candidateMigrateSql: "ALTER TABLE users ADD COLUMN nickname TEXT;",
      fixtureSql: baseSeed,
      baselineTestJs: baseAppTest,
      candidateTestJs: `
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          // Candidate app expects column 'missing_field' that migration forgot to add!
          await c.query("SELECT missing_field FROM users");
        } finally {
          await c.end();
        }
      `,
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("INCOMPATIBLE");
    expect(report.exitCode).toBe(1);
    expect(report.stages.previousAppCompatibility.status).toBe("PASS");
    expect(report.stages.candidateAppCompatibility.status).toBe("FAIL");
    expect(report.stages.candidateAppCompatibility.postgresError?.sqlstate).toBe("42703");
  });
});
