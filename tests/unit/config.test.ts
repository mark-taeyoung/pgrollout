import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../../src/config/loader.js";

describe("loadConfig", () => {
  let tempRoot: string;
  let projectDir: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pgrc-config-test-"));
    projectDir = path.join(tempRoot, "project");
    fs.mkdirSync(path.join(projectDir, "baseline"), { recursive: true });
    fs.mkdirSync(path.join(projectDir, "candidate"), { recursive: true });
    fs.mkdirSync(path.join(projectDir, "fixtures"), { recursive: true });
    fs.mkdirSync(path.join(projectDir, "assertions"), { recursive: true });
    fs.writeFileSync(path.join(projectDir, "fixtures", "seed.sql"), "SELECT 1;\n", "utf8");
    fs.writeFileSync(path.join(projectDir, "assertions", "check.sql"), "SELECT TRUE;\n", "utf8");
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function writeConfig(content: unknown, fileName = "rollout-check.json"): string {
    const filePath = path.join(projectDir, fileName);
    fs.writeFileSync(filePath, JSON.stringify(content, null, 2), "utf8");
    return filePath;
  }

  it("loads and resolves a valid minimal configuration with defaults", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      baseline: {
        cwd: "./baseline",
        migrate: { command: "node", args: ["migrate.mjs"] },
      },
      candidate: {
        cwd: "./candidate",
        migrate: { command: "node", args: ["migrate.mjs"] },
      },
    });

    const resolved = loadConfig(cfgPath);
    expect(resolved.schemaVersion).toBe("1");
    expect(resolved.postgresImage).toBe("postgres:17-alpine");
    expect(resolved.baseline.cwd).toBe(fs.realpathSync(path.join(projectDir, "baseline")));
    expect(resolved.candidate.cwd).toBe(fs.realpathSync(path.join(projectDir, "candidate")));
    expect(resolved.timeouts.migrateMs).toBe(30_000);
    expect(resolved.timeouts.testMs).toBe(60_000);
    expect(resolved.env.databaseUrlVar).toBe("DATABASE_URL");
    expect(resolved.report.format).toBe("text");
    expect(resolved.report.includeSubprocessOutput).toBe(false);
  });

  it("resolves postgres.version tag into official alpine image by default", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      postgres: { version: "16" },
      baseline: { migrate: { command: "echo" } },
      candidate: { migrate: { command: "echo" } },
    });

    expect(loadConfig(cfgPath).postgresImage).toBe("postgres:16-alpine");
  });

  it("loads fixture paths and assertion SQL files", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      baseline: { migrate: { command: "echo" } },
      candidate: { migrate: { command: "echo" } },
      fixtures: ["./fixtures/seed.sql"],
      assertions: [
        {
          name: "row-check",
          file: "./assertions/check.sql",
          when: "both",
        },
      ],
    });

    const resolved = loadConfig(cfgPath);
    expect(resolved.fixtures).toHaveLength(1);
    expect(resolved.assertions[0]?.sql).toContain("SELECT TRUE;");
    expect(resolved.assertions[0]?.when).toBe("both");
    expect(resolved.assertions[0]?.expect).toBe(true);
  });

  it("rejects unknown top-level keys", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      unknownField: true,
      baseline: { migrate: { command: "echo" } },
      candidate: { migrate: { command: "echo" } },
    });

    expect(() => loadConfig(cfgPath)).toThrow(ConfigError);
  });

  it("rejects conflicting postgres.image and postgres.version", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      postgres: { image: "postgres:17-alpine", version: "17" },
      baseline: { migrate: { command: "echo" } },
      candidate: { migrate: { command: "echo" } },
    });

    expect(() => loadConfig(cfgPath)).toThrow(ConfigError);
  });

  it("rejects reserved database env overrides inside command env", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      baseline: {
        migrate: {
          command: "echo",
          env: { DATABASE_URL: "postgres://prod:secret@db.prod:5432/app" },
        },
      },
      candidate: { migrate: { command: "echo" } },
    });

    expect(() => loadConfig(cfgPath)).toThrow(/reserved PostgreSQL environment variable/i);
  });

  it("rejects custom databaseUrlVar override inside command env", () => {
    const cfgPath = writeConfig({
      schemaVersion: "1",
      env: { databaseUrlVar: "APP_PG_URL" },
      baseline: {
        migrate: {
          command: "echo",
          env: { APP_PG_URL: "postgres://prod/db" },
        },
      },
      candidate: { migrate: { command: "echo" } },
    });

    expect(() => loadConfig(cfgPath)).toThrow(/APP_PG_URL/);
  });

  it("rejects duplicate assertion names and invalid sql/file combinations", () => {
    const dupPath = writeConfig(
      {
        schemaVersion: "1",
        baseline: { migrate: { command: "echo" } },
        candidate: { migrate: { command: "echo" } },
        assertions: [
          { name: "dup", sql: "SELECT TRUE;" },
          { name: "dup", sql: "SELECT TRUE;" },
        ],
      },
      "dup.json",
    );
    expect(() => loadConfig(dupPath)).toThrow(/Duplicate assertion name/);

    const bothPath = writeConfig(
      {
        schemaVersion: "1",
        baseline: { migrate: { command: "echo" } },
        candidate: { migrate: { command: "echo" } },
        assertions: [{ name: "bad", sql: "SELECT TRUE;", file: "./assertions/check.sql" }],
      },
      "both.json",
    );
    expect(() => loadConfig(bothPath)).toThrow(/exactly one of 'sql' or 'file'/);
  });

  it("blocks path traversal outside config directory unless allowExternalPaths is enabled", () => {
    const outsideFile = path.join(tempRoot, "outside.sql");
    fs.writeFileSync(outsideFile, "SELECT 1;\n", "utf8");

    const cfgPath = writeConfig({
      schemaVersion: "1",
      baseline: { migrate: { command: "echo" } },
      candidate: { migrate: { command: "echo" } },
      fixtures: ["../outside.sql"],
    });

    expect(() => loadConfig(cfgPath)).toThrow(/Path containment violation/);

    const allowed = loadConfig(cfgPath, { allowExternalPaths: true });
    expect(allowed.fixtures[0]).toBe(fs.realpathSync(outsideFile));
  });

  it("blocks symlink escapes outside config directory", () => {
    const outsideDir = path.join(tempRoot, "secret-outside");
    fs.mkdirSync(outsideDir);
    const outsideFile = path.join(outsideDir, "leak.sql");
    fs.writeFileSync(outsideFile, "SELECT 1;\n", "utf8");

    const linkPath = path.join(projectDir, "fixtures", "symlink.sql");
    fs.symlinkSync(outsideFile, linkPath);

    const cfgPath = writeConfig({
      schemaVersion: "1",
      baseline: { migrate: { command: "echo" } },
      candidate: { migrate: { command: "echo" } },
      fixtures: ["./fixtures/symlink.sql"],
    });

    expect(() => loadConfig(cfgPath)).toThrow(/Path containment violation/);
  });

  it("throws ConfigError when file does not exist or contains malformed JSON", () => {
    expect(() => loadConfig(path.join(projectDir, "missing.json"))).toThrow(ConfigError);

    const badJson = path.join(projectDir, "bad.json");
    fs.writeFileSync(badJson, "{ not json", "utf8");
    expect(() => loadConfig(badJson)).toThrow(ConfigError);
  });
});
