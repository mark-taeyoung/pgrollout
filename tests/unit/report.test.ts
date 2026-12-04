import { describe, expect, it } from "vitest";
import { formatJsonReport } from "../../src/report/json.js";
import { formatTextReport } from "../../src/report/text.js";
import { createSkippedStage, type RolloutCheckReport } from "../../src/report/types.js";
import { SecretRedactor } from "../../src/security/redactor.js";

function makeSampleReport(): RolloutCheckReport {
  return {
    reportSchemaVersion: "1",
    toolVersion: "0.1.0",
    runId: "abc123",
    startedAt: "2026-12-04T00:00:00.000Z",
    finishedAt: "2026-12-04T00:00:02.000Z",
    durationMs: 2000,
    result: "INCOMPATIBLE",
    exitCode: 1,
    postgres: {
      image: "postgres:17-alpine",
      serverVersion: "17.12",
    },
    stages: {
      baselineMigration: { status: "PASS", durationMs: 200, summary: "Applied baseline" },
      baselineApplication: { status: "PASS", durationMs: 300, summary: "Baseline tests passed" },
      candidateMigration: { status: "PASS", durationMs: 150, summary: "Applied candidate" },
      dataIntegrity: { status: "PASS", durationMs: 50, summary: "1 assertion passed" },
      previousAppCompatibility: {
        status: "FAIL",
        durationMs: 250,
        summary: "Previous application test failed",
        exitCode: 1,
        postgresError: {
          sqlstate: "42703",
          condition: "undefined_column",
          message: 'column "legacy_col" does not exist',
        },
      },
      candidateAppCompatibility: {
        status: "PASS",
        durationMs: 210,
        summary: "Candidate tests passed",
      },
    },
    assertions: [
      {
        name: "users-preserved",
        when: "both",
        status: "PASS",
        expected: true,
        actual: true,
        durationMs: 5,
      },
    ],
    errors: [
      {
        stage: "previousAppCompatibility",
        summary: "Previous application test failed with exit code 1.",
        exitCode: 1,
        postgresError: {
          sqlstate: "42703",
          condition: "undefined_column",
          message: 'column "legacy_col" does not exist',
        },
      },
    ],
    unverifiedAreas: [
      "Checks cover only the configured migrations, fixtures, SQL assertions, and application test suites.",
    ],
  };
}

describe("report formatters", () => {
  it("formats human-readable terminal report with stages and SQLSTATE diagnostics", () => {
    const text = formatTextReport(makeSampleReport());
    expect(text).toContain("PG Rollout Check v0.1.0");
    expect(text).toContain("Baseline migration");
    expect(text).toContain("Previous application compatibility");
    expect(text).toContain("Result: INCOMPATIBLE");
    expect(text).toContain("PostgreSQL error: undefined_column");
    expect(text).toContain("SQLSTATE: 42703");
    expect(text).toContain("Unverified / Scope Notes:");
  });

  it("formats valid versioned JSON report and scrubs any residual secrets", () => {
    const redactor = new SecretRedactor();
    redactor.registerSecret("secret_token_999");

    const report = makeSampleReport();
    report.stages.baselineApplication = createSkippedStage("Skipped with secret_token_999");

    const jsonText = formatJsonReport(report, redactor);
    const parsed = JSON.parse(jsonText) as RolloutCheckReport;
    expect(parsed.reportSchemaVersion).toBe("1");
    expect(parsed.exitCode).toBe(1);
    expect(jsonText).not.toContain("secret_token_999");
  });
});
