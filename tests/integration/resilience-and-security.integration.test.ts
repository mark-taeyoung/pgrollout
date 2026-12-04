import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/loader.js";
import { runRolloutCheck } from "../../src/engine/runner.js";
import type { RolloutCheckReport } from "../../src/report/types.js";
import { CLI_BIN, createScenarioProject, listContainersByRunId, runBuiltCli } from "./helpers.js";

describe("resilience, isolation, security, CLI E2E, and multi-version PostgreSQL", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("15 & 19 & 20. CLI returns exit code 2 and valid JSON on invalid configuration", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pgrc-badcfg-"));
    tempDirs.push(tmpDir);

    const badCfgPath = path.join(tmpDir, "rollout-check.json");
    fs.writeFileSync(badCfgPath, JSON.stringify({ schemaVersion: "999" }), "utf8");

    const res = runBuiltCli(["run", "--config", badCfgPath, "--format", "json"]);
    expect(res.status).toBe(2);

    const parsed = JSON.parse(res.stdout) as RolloutCheckReport;
    expect(parsed.reportSchemaVersion).toBe("1");
    expect(parsed.result).toBe("CONFIG_ERROR");
    expect(parsed.exitCode).toBe(2);
    expect(parsed.errors[0]?.stage).toBe("configuration");
  });

  it("16. returns INFRASTRUCTURE_ERROR (exit 2) when PostgreSQL container fails to start", async () => {
    const setup = createScenarioProject({
      postgresImage: "postgres:definitely-nonexistent-pgrc-tag-999999",
      baselineMigrateSql: "SELECT 1;",
      candidateMigrateSql: "SELECT 1;",
      startupTimeoutMs: 5000,
    });
    tempDirs.push(setup.rootDir);

    const runId = `failstart_${crypto.randomBytes(4).toString("hex")}`;
    const report = await runRolloutCheck(loadConfig(setup.configPath), { runId });
    expect(report.result).toBe("INFRASTRUCTURE_ERROR");
    expect(report.exitCode).toBe(2);
    expect(listContainersByRunId(runId)).toEqual([]);
  });

  it("17. terminates timed-out commands cleanly and reports timedOut", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE t (id INT);",
      candidateMigrateSql: "SELECT 1;",
      baselineTestJs: `
        // Baseline passes immediately
      `,
      candidateTestJs: `
        // Hang past timeoutMs
        await new Promise((resolve) => setTimeout(resolve, 30000));
      `,
      timeoutMs: 400,
    });
    tempDirs.push(setup.rootDir);

    const runId = `timeout_${crypto.randomBytes(4).toString("hex")}`;
    const report = await runRolloutCheck(loadConfig(setup.configPath), { runId });
    expect(report.result).toBe("INCOMPATIBLE");
    expect(report.exitCode).toBe(1);
    expect(report.stages.candidateAppCompatibility.status).toBe("FAIL");
    expect(report.stages.candidateAppCompatibility.timedOut).toBe(true);
    expect(listContainersByRunId(runId)).toEqual([]);
  });

  it("18. cleans up ephemeral Docker containers on PASS, FAIL, AbortSignal, and CLI SIGINT", async () => {
    const passSetup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE t (id INT);",
      candidateMigrateSql: "ALTER TABLE t ADD COLUMN note TEXT;",
    });
    tempDirs.push(passSetup.rootDir);

    const passRunId = `cleanup_pass_${crypto.randomBytes(4).toString("hex")}`;
    const passReport = await runRolloutCheck(loadConfig(passSetup.configPath), { runId: passRunId });
    expect(passReport.exitCode).toBe(0);
    expect(listContainersByRunId(passRunId)).toEqual([]);

    const failSetup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE t (id INT);",
      candidateMigrateSql: "INVALID SQL;",
    });
    tempDirs.push(failSetup.rootDir);

    const failRunId = `cleanup_fail_${crypto.randomBytes(4).toString("hex")}`;
    const failReport = await runRolloutCheck(loadConfig(failSetup.configPath), { runId: failRunId });
    expect(failReport.exitCode).toBe(1);
    expect(listContainersByRunId(failRunId)).toEqual([]);

    // AbortSignal mid-run cleanup check
    const abortSetup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE t (id INT);",
      candidateMigrateSql: "SELECT 1;",
      baselineTestJs: "await new Promise((r) => setTimeout(r, 20000));",
    });
    tempDirs.push(abortSetup.rootDir);

    const abortRunId = `cleanup_abort_${crypto.randomBytes(4).toString("hex")}`;
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 3500);

    const abortReport = await runRolloutCheck(loadConfig(abortSetup.configPath), {
      runId: abortRunId,
      abortSignal: controller.signal,
    });
    expect(abortReport.exitCode).toBe(2);
    expect(listContainersByRunId(abortRunId)).toEqual([]);

    // Live CLI SIGINT cleanup check
    const beforeIds = new Set(
      execFileSync("docker", ["ps", "-a", "-q"], { encoding: "utf8" })
        .split(/\r?\n/)
        .filter(Boolean),
    );
    const markerFile = path.join(abortSetup.rootDir, "started.marker");
    const sigSetup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE t (id INT);",
      candidateMigrateSql: "SELECT 1;",
      baselineTestJs: `
        import fs from "node:fs";
        fs.writeFileSync(${JSON.stringify(markerFile)}, "ready");
        await new Promise((r) => setTimeout(r, 30000));
      `,
    });
    tempDirs.push(sigSetup.rootDir);

    const child = spawn(process.execPath, [CLI_BIN, "run", "--config", sigSetup.configPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 45_000;
      const poll = setInterval(() => {
        if (fs.existsSync(markerFile)) {
          clearInterval(poll);
          child.kill("SIGINT");
          resolve();
          return;
        }
        if (Date.now() > deadline) {
          clearInterval(poll);
          child.kill("SIGKILL");
          reject(new Error("Timed out waiting for baseline test marker before SIGINT"));
        }
      }, 100);
    });

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on("close", (code) => {
        resolve(code);
      });
    });
    expect(exitCode).toBe(2);

    const afterIds = execFileSync("docker", ["ps", "-a", "-q"], { encoding: "utf8" })
      .split(/\r?\n/)
      .filter((id) => id.length > 0 && !beforeIds.has(id));
    expect(afterIds).toEqual([]);
  });

  it("19 & 20 & 21. CLI validates exit codes (0/1/2), JSON-only stdout, and redacts credentials", () => {
    // Exit 0 + JSON validation
    const okSetup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE items (id SERIAL PRIMARY KEY, label TEXT NOT NULL);",
      candidateMigrateSql: "ALTER TABLE items ADD COLUMN note TEXT;",
      fixtureSql: "INSERT INTO items (label) VALUES ('ok');",
      baselineTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        const r = await c.query("SELECT label FROM items");
        assert.equal(r.rows[0].label, "ok");
        await c.end();
      `,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        const r = await c.query("SELECT label, note FROM items");
        assert.equal(r.rows[0].label, "ok");
        await c.end();
      `,
      assertions: [{ name: "items-present", sql: "SELECT COUNT(*) = 1 FROM items;" }],
    });
    tempDirs.push(okSetup.rootDir);

    const okRes = runBuiltCli(["run", "--config", okSetup.configPath, "--format", "json"]);
    expect(okRes.status).toBe(0);
    const okReport = JSON.parse(okRes.stdout) as RolloutCheckReport;
    expect(okReport.result).toBe("COMPATIBLE");
    expect(okReport.exitCode).toBe(0);

    // Exit 1 + Secret Redaction check even with --verbose
    const leakSetup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE users (id SERIAL PRIMARY KEY, full_name TEXT NOT NULL);",
      candidateMigrateSql: "ALTER TABLE users DROP COLUMN full_name;",
      fixtureSql: "INSERT INTO users (full_name) VALUES ('Alice');",
      baselineTestJs: `
        import { Client } from "pg";
        console.log("LEAK_URI=" + process.env.DATABASE_URL);
        console.error("LEAK_PW=" + process.env.PGPASSWORD);
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          await c.query("SELECT full_name FROM users");
        } finally {
          await c.end();
        }
      `,
    });
    tempDirs.push(leakSetup.rootDir);

    const failJsonRes = runBuiltCli([
      "run",
      "--config",
      leakSetup.configPath,
      "--format",
      "json",
      "--verbose",
    ]);
    expect(failJsonRes.status).toBe(1);
    const failReport = JSON.parse(failJsonRes.stdout) as RolloutCheckReport;
    expect(failReport.result).toBe("INCOMPATIBLE");
    expect(failReport.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42703");
    expect(failJsonRes.stdout).not.toMatch(/postgresql:\/\/pgrc_/i);
    expect(failJsonRes.stdout).toContain("[REDACTED]");
    expect(failJsonRes.stderr).not.toMatch(/postgresql:\/\/pgrc_/i);
  });

  it("22. strictly isolates database state across Scenarios A, B, and C", async () => {
    const setup = createScenarioProject({
      baselineMigrateSql: "CREATE TABLE events (id SERIAL PRIMARY KEY, tag TEXT NOT NULL);",
      candidateMigrateSql: "ALTER TABLE events ADD COLUMN version INTEGER NOT NULL DEFAULT 2;",
      fixtureSql: "INSERT INTO events (tag) VALUES ('seed-event');",
      baselineTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          // Verify only the clean fixture row exists before mutating
          const before = await c.query("SELECT tag FROM events ORDER BY id");
          assert.deepEqual(before.rows.map((r) => r.tag), ["seed-event"]);

          // Mutate aggressively: delete seed and insert scenario-specific sentinel
          await c.query("DELETE FROM events");
          await c.query("INSERT INTO events (tag) VALUES ($1)", ["mutated-in-" + process.env.PGROLLOUT_SCENARIO]);
        } finally {
          await c.end();
        }
      `,
      candidateTestJs: `
        import assert from "node:assert/strict";
        import { Client } from "pg";
        const c = new Client({ connectionString: process.env.DATABASE_URL });
        await c.connect();
        try {
          // Scenario C must see ONLY the clean fixture row, with zero mutations from A or B!
          const rows = await c.query("SELECT tag, version FROM events ORDER BY id");
          assert.deepEqual(rows.rows, [{ tag: "seed-event", version: 2 }]);
        } finally {
          await c.end();
        }
      `,
      assertions: [
        {
          name: "clean-seed-only",
          sql: "SELECT COUNT(*) = 1 AND bool_and(tag = 'seed-event') FROM events;",
          when: "after-candidate",
        },
      ],
    });
    tempDirs.push(setup.rootDir);

    const report = await runRolloutCheck(loadConfig(setup.configPath));
    expect(report.result).toBe("COMPATIBLE");
    expect(report.exitCode).toBe(0);
  });

  it.each(["postgres:16-alpine", "postgres:18-alpine"])(
    "verifies real compatibility across PostgreSQL image %s",
    async (image) => {
      const setup = createScenarioProject({
        postgresImage: image,
        baselineMigrateSql: "CREATE TABLE widgets (id SERIAL PRIMARY KEY, name TEXT NOT NULL);",
        candidateMigrateSql: "ALTER TABLE widgets ADD COLUMN active BOOLEAN NOT NULL DEFAULT true;",
        fixtureSql: "INSERT INTO widgets (name) VALUES ('gear');",
        baselineTestJs: `
          import assert from "node:assert/strict";
          import { Client } from "pg";
          const c = new Client({ connectionString: process.env.DATABASE_URL });
          await c.connect();
          const r = await c.query("SELECT name FROM widgets");
          assert.equal(r.rows[0].name, "gear");
          await c.end();
        `,
        candidateTestJs: `
          import assert from "node:assert/strict";
          import { Client } from "pg";
          const c = new Client({ connectionString: process.env.DATABASE_URL });
          await c.connect();
          const r = await c.query("SELECT name, active FROM widgets");
          assert.deepEqual(r.rows[0], { name: "gear", active: true });
          await c.end();
        `,
        assertions: [{ name: "widget-exists", sql: "SELECT COUNT(*) = 1 FROM widgets;" }],
      });
      tempDirs.push(setup.rootDir);

      const report = await runRolloutCheck(loadConfig(setup.configPath));
      expect(report.result).toBe("COMPATIBLE");
      expect(report.exitCode).toBe(0);
      expect(report.postgres.serverVersion).toBeTruthy();
    },
  );
});
