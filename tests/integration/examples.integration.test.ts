import path from "node:path";
import { describe, expect, it } from "vitest";
import type { RolloutCheckReport } from "../../src/report/types.js";
import { REPO_ROOT, runBuiltCli } from "./helpers.js";

describe("standalone integration examples", () => {
  it("runs examples/raw-sql compatible (0) and breaking (1)", () => {
    const exampleDir = path.join(REPO_ROOT, "examples", "raw-sql");

    const passRes = runBuiltCli([
      "run",
      "--config",
      path.join(exampleDir, "rollout-check.json"),
      "--format",
      "json",
    ]);
    expect(passRes.status).toBe(0);
    const passReport = JSON.parse(passRes.stdout) as RolloutCheckReport;
    expect(passReport.result).toBe("COMPATIBLE");

    const failRes = runBuiltCli([
      "run",
      "--config",
      path.join(exampleDir, "rollout-check.breaking.json"),
      "--format",
      "json",
    ]);
    expect(failRes.status).toBe(1);
    const failReport = JSON.parse(failRes.stdout) as RolloutCheckReport;
    expect(failReport.result).toBe("INCOMPATIBLE");
    expect(failReport.stages.previousAppCompatibility.status).toBe("FAIL");
    expect(failReport.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42703");
    expect(failReport.stages.candidateAppCompatibility.status).toBe("PASS");
  });

  it("runs examples/prisma compatible (0) and breaking (1)", () => {
    const exampleDir = path.join(REPO_ROOT, "examples", "prisma");

    const passRes = runBuiltCli([
      "run",
      "--config",
      path.join(exampleDir, "rollout-check.json"),
      "--format",
      "json",
    ]);
    expect(passRes.status).toBe(0);
    const passReport = JSON.parse(passRes.stdout) as RolloutCheckReport;
    expect(passReport.result).toBe("COMPATIBLE");

    const failRes = runBuiltCli([
      "run",
      "--config",
      path.join(exampleDir, "rollout-check.breaking.json"),
      "--format",
      "json",
    ]);
    expect(failRes.status).toBe(1);
    const failReport = JSON.parse(failRes.stdout) as RolloutCheckReport;
    expect(failReport.result).toBe("INCOMPATIBLE");
    expect(failReport.stages.previousAppCompatibility.status).toBe("FAIL");
    expect(failReport.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42703");
    expect(failReport.stages.candidateAppCompatibility.status).toBe("PASS");
  });

  it("runs examples/drizzle compatible (0) and breaking (1)", () => {
    const exampleDir = path.join(REPO_ROOT, "examples", "drizzle");

    const passRes = runBuiltCli([
      "run",
      "--config",
      path.join(exampleDir, "rollout-check.json"),
      "--format",
      "json",
    ]);
    expect(passRes.status).toBe(0);
    const passReport = JSON.parse(passRes.stdout) as RolloutCheckReport;
    expect(passReport.result).toBe("COMPATIBLE");

    const failRes = runBuiltCli([
      "run",
      "--config",
      path.join(exampleDir, "rollout-check.breaking.json"),
      "--format",
      "json",
    ]);
    expect(failRes.status).toBe(1);
    const failReport = JSON.parse(failRes.stdout) as RolloutCheckReport;
    expect(failReport.result).toBe("INCOMPATIBLE");
    expect(failReport.stages.previousAppCompatibility.status).toBe("FAIL");
    expect(failReport.stages.previousAppCompatibility.postgresError?.sqlstate).toBe("42703");
    expect(failReport.stages.candidateAppCompatibility.status).toBe("PASS");
  });
});
