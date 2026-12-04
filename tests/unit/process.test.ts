import os from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { buildSubprocessEnv, runSubprocess } from "../../src/engine/process.js";
import type { DatabaseConnectionInfo } from "../../src/postgres/container.js";
import { SecretRedactor } from "../../src/security/redactor.js";

const SAMPLE_CONN: DatabaseConnectionInfo = {
  dbName: "pgrc_test_abcd",
  host: "127.0.0.1",
  port: 54321,
  user: "pgrc_user",
  password: "ephemeral_secret_password",
  connectionUri: "postgresql://pgrc_user:ephemeral_secret_password@127.0.0.1:54321/pgrc_test_abcd",
};

describe("subprocess execution", () => {
  const originalSecret = process.env.HOST_SECRET_SHOULD_NOT_LEAK;

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.HOST_SECRET_SHOULD_NOT_LEAK;
    } else {
      process.env.HOST_SECRET_SHOULD_NOT_LEAK = originalSecret;
    }
  });

  it("excludes non-allowlisted host environment variables and prioritizes ephemeral DB vars", () => {
    const env = buildSubprocessEnv(
      {
        PATH: "/usr/bin",
        AWS_SECRET_ACCESS_KEY: "super-secret-aws",
        CUSTOM_ALLOWED: "allowed-value",
        DATABASE_URL: "postgres://prod:real@prod.db/prod",
      },
      { CUSTOM_LOCAL: "local-value" },
      ["CUSTOM_ALLOWED"],
      SAMPLE_CONN,
      "APP_DB_URL",
      "backward-compatibility",
    );

    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.CUSTOM_ALLOWED).toBe("allowed-value");
    expect(env.CUSTOM_LOCAL).toBe("local-value");
    expect(env.DATABASE_URL).toBe(SAMPLE_CONN.connectionUri);
    expect(env.APP_DB_URL).toBe(SAMPLE_CONN.connectionUri);
    expect(env.PGPASSWORD).toBe(SAMPLE_CONN.password);
    expect(env.PGROLLOUT_SCENARIO).toBe("backward-compatibility");
  });

  it("executes commands without shell interpolation and redacts leaked secrets", async () => {
    process.env.HOST_SECRET_SHOULD_NOT_LEAK = "dont_leak_me";
    const redactor = new SecretRedactor();
    redactor.registerConnectionUri(SAMPLE_CONN.connectionUri);

    const res = await runSubprocess({
      spec: {
        command: process.execPath,
        args: [
          "-e",
          "console.log(process.argv[1]); console.log('HOST=' + process.env.HOST_SECRET_SHOULD_NOT_LEAK); console.error(process.env.DATABASE_URL);",
          "literal; echo INJECTED",
        ],
        cwd: os.tmpdir(),
        timeoutMs: 5000,
        env: {},
      },
      connection: SAMPLE_CONN,
      databaseUrlVar: "DATABASE_URL",
      passThroughEnv: [],
      scenarioName: "unit-test",
      redactor,
    });

    expect(res.success).toBe(true);
    expect(res.stdout).toContain("literal; echo INJECTED");
    expect(res.stdout).toContain("HOST=undefined");
    expect(res.stderr).not.toContain(SAMPLE_CONN.password);
    expect(res.stderr).not.toContain(SAMPLE_CONN.connectionUri);
    expect(res.stderr).toContain("[REDACTED]");
  });

  it("terminates timed-out subprocesses cleanly", async () => {
    const redactor = new SecretRedactor();
    const res = await runSubprocess({
      spec: {
        command: process.execPath,
        args: ["-e", "setInterval(() => {}, 1000);"],
        cwd: os.tmpdir(),
        timeoutMs: 150,
        env: {},
      },
      connection: SAMPLE_CONN,
      databaseUrlVar: "DATABASE_URL",
      passThroughEnv: [],
      scenarioName: "timeout-test",
      redactor,
    });

    expect(res.success).toBe(false);
    expect(res.timedOut).toBe(true);
  });

  it("aborts cleanly when AbortSignal fires", async () => {
    const redactor = new SecretRedactor();
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 100);

    const res = await runSubprocess({
      spec: {
        command: process.execPath,
        args: ["-e", "setInterval(() => {}, 1000);"],
        cwd: os.tmpdir(),
        timeoutMs: 5000,
        env: {},
      },
      connection: SAMPLE_CONN,
      databaseUrlVar: "DATABASE_URL",
      passThroughEnv: [],
      scenarioName: "abort-test",
      redactor,
      abortSignal: controller.signal,
    });

    expect(res.success).toBe(false);
    expect(res.aborted).toBe(true);
  });
});
