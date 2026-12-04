import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
export const CLI_BIN = path.join(REPO_ROOT, "dist", "cli", "bin.js");
export const PG_NODE_MODULES = path.join(REPO_ROOT, "node_modules");

export interface ScenarioFixtureSetup {
  rootDir: string;
  configPath: string;
}

export interface CreateScenarioProjectOptions {
  postgresImage?: string;
  baselineMigrateSql: string;
  candidateMigrateSql: string;
  fixtureSql?: string;
  baselineTestJs?: string;
  candidateTestJs?: string;
  assertions?: {
    name: string;
    sql: string;
    expect?: boolean;
    when?: "after-candidate" | "both";
  }[];
  timeoutMs?: number;
  startupTimeoutMs?: number;
}

export function createScenarioProject(
  options: CreateScenarioProjectOptions,
): ScenarioFixtureSetup {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "pgrc-int-"));
  const baseDir = path.join(rootDir, "baseline");
  const candDir = path.join(rootDir, "candidate");
  const fixturesDir = path.join(rootDir, "fixtures");

  fs.mkdirSync(baseDir, { recursive: true });
  fs.mkdirSync(candDir, { recursive: true });
  fs.mkdirSync(fixturesDir, { recursive: true });

  // Symlink node_modules so scenario scripts can import "pg" seamlessly without network installs.
  fs.symlinkSync(PG_NODE_MODULES, path.join(rootDir, "node_modules"), "dir");

  const sqlExecHelper = `
import fs from "node:fs";
import { Client } from "pg";
const sql = fs.readFileSync(new URL("./migration.sql", import.meta.url), "utf8");
const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  if (sql.trim().length > 0) {
    await client.query(sql);
  }
} finally {
  await client.end();
}
`;

  fs.writeFileSync(path.join(baseDir, "migration.sql"), options.baselineMigrateSql, "utf8");
  fs.writeFileSync(path.join(baseDir, "migrate.mjs"), sqlExecHelper, "utf8");

  fs.writeFileSync(path.join(candDir, "migration.sql"), options.candidateMigrateSql, "utf8");
  fs.writeFileSync(path.join(candDir, "migrate.mjs"), sqlExecHelper, "utf8");

  const fixtures: string[] = [];
  if (options.fixtureSql !== undefined) {
    fs.writeFileSync(path.join(fixturesDir, "seed.sql"), options.fixtureSql, "utf8");
    fixtures.push("./fixtures/seed.sql");
  }

  let hasBaseTest = false;
  if (options.baselineTestJs !== undefined) {
    fs.writeFileSync(path.join(baseDir, "test.mjs"), options.baselineTestJs, "utf8");
    hasBaseTest = true;
  }

  let hasCandTest = false;
  if (options.candidateTestJs !== undefined) {
    fs.writeFileSync(path.join(candDir, "test.mjs"), options.candidateTestJs, "utf8");
    hasCandTest = true;
  }

  const configObj: Record<string, unknown> = {
    schemaVersion: "1",
    postgres: options.postgresImage
      ? { image: options.postgresImage }
      : { version: "17-alpine" },
    baseline: {
      cwd: "./baseline",
      migrate: {
        command: process.execPath,
        args: ["migrate.mjs"],
      },
      ...(hasBaseTest
        ? {
            test: {
              command: process.execPath,
              args: ["test.mjs"],
            },
          }
        : {}),
    },
    candidate: {
      cwd: "./candidate",
      migrate: {
        command: process.execPath,
        args: ["migrate.mjs"],
      },
      ...(hasCandTest
        ? {
            test: {
              command: process.execPath,
              args: ["test.mjs"],
            },
          }
        : {}),
    },
    fixtures,
    assertions: options.assertions ?? [],
    timeouts: {
      containerStartMs: options.startupTimeoutMs ?? 60_000,
      migrateMs: options.timeoutMs ?? 20_000,
      testMs: options.timeoutMs ?? 20_000,
      assertionMs: options.timeoutMs ?? 10_000,
    },
  };

  const configPath = path.join(rootDir, "rollout-check.json");
  fs.writeFileSync(configPath, JSON.stringify(configObj, null, 2), "utf8");

  return { rootDir, configPath };
}

export function listContainersByRunId(runId: string): string[] {
  const out = execFileSync(
    "docker",
    ["ps", "-a", "-q", "--filter", `label=pg-rollout-check.run-id=${runId}`],
    { encoding: "utf8" },
  );
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function runBuiltCli(args: string[], cwd = REPO_ROOT): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const res = spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd,
    encoding: "utf8",
  });
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
  };
}
