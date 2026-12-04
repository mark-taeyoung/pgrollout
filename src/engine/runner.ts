import crypto from "node:crypto";
import type { ResolvedRolloutConfig } from "../config/schema.js";
import {
  InfrastructureError,
  startPostgresContainer,
  type PostgresContainerHandle,
} from "../postgres/container.js";
import { createIsolatedDatabase, dropIsolatedDatabase } from "../postgres/database.js";
import { extractPgErrorFromOutput, type PostgresErrorInfo } from "../postgres/sqlstate.js";
import {
  createSkippedStage,
  type DiagnosticError,
  type ExitCode,
  type RolloutCheckReport,
  type RolloutResult,
  type StageKey,
  type StageReport,
} from "../report/types.js";
import { SecretRedactor } from "../security/redactor.js";
import { getToolVersion } from "../version.js";
import { runSqlAssertions, type AssertionEvaluationResult } from "./assertions.js";
import { loadSqlFixtures } from "./fixtures.js";
import { runSubprocess, type ProcessExecutionResult } from "./process.js";

export interface RunRolloutOptions {
  abortSignal?: AbortSignal;
  includeSubprocessOutput?: boolean;
  runId?: string;
}

const STAGE_SCOPE_NOTE =
  "Checks cover only the configured migrations, fixtures, SQL assertions, and application test suites; lock contention, large-table rewrite duration, and untested production queries are outside verification scope.";

function buildSubprocessErrorDiagnostic(
  stage: StageKey,
  label: string,
  proc: ProcessExecutionResult,
  pgError: PostgresErrorInfo | undefined,
  includeOutput: boolean,
): DiagnosticError {
  let summary: string;
  if (proc.aborted) {
    summary = `${label} was aborted by signal.`;
  } else if (proc.timedOut) {
    summary = `${label} timed out after ${proc.durationMs}ms.`;
  } else if (proc.spawnError !== undefined) {
    summary = `${label} failed to start: ${proc.spawnError}`;
  } else {
    summary = `${label} failed with exit code ${proc.exitCode ?? "unknown"}.`;
  }

  const outputObj =
    includeOutput && (proc.stdout.length > 0 || proc.stderr.length > 0)
      ? {
          ...(proc.stdout.length > 0 ? { stdout: proc.stdout } : {}),
          ...(proc.stderr.length > 0 ? { stderr: proc.stderr } : {}),
        }
      : undefined;

  return {
    stage,
    summary,
    ...(proc.timedOut ? { timedOut: true } : {}),
    ...(proc.exitCode !== null ? { exitCode: proc.exitCode } : {}),
    ...(pgError !== undefined ? { postgresError: pgError } : {}),
    ...(outputObj !== undefined ? { subprocessOutput: outputObj } : {}),
  };
}

async function observeProcessPgError(
  container: PostgresContainerHandle,
  dbName: string,
  proc: ProcessExecutionResult,
  redactor: SecretRedactor,
): Promise<PostgresErrorInfo | undefined> {
  const fromServerLogs = await container.logObserver.waitForLatestErrorForDatabase(dbName, 250);
  if (fromServerLogs !== undefined) {
    return fromServerLogs;
  }
  return extractPgErrorFromOutput(`${proc.stderr}\n${proc.stdout}`, redactor);
}

export async function runRolloutCheck(
  config: ResolvedRolloutConfig,
  options: RunRolloutOptions = {},
): Promise<RolloutCheckReport> {
  const startedAtDate = new Date();
  const startedAtMs = startedAtDate.getTime();
  const runId = options.runId ?? crypto.randomBytes(6).toString("hex");
  const includeOutput = options.includeSubprocessOutput ?? config.report.includeSubprocessOutput;
  const redactor = new SecretRedactor();

  const stages: Record<StageKey, StageReport> = {
    baselineMigration: createSkippedStage("Not executed"),
    baselineApplication: createSkippedStage("Not executed"),
    candidateMigration: createSkippedStage("Not executed"),
    dataIntegrity: createSkippedStage("Not executed"),
    previousAppCompatibility: createSkippedStage("Not executed"),
    candidateAppCompatibility: createSkippedStage("Not executed"),
  };

  const assertionsReport: AssertionEvaluationResult[] = [];
  const errors: DiagnosticError[] = [];
  const unverifiedAreas: string[] = [];

  if (config.fixtures.length === 0) {
    unverifiedAreas.push(
      "No SQL fixture files configured; migration behavior against pre-existing rows was not tested.",
    );
  }
  if (!config.baseline.test) {
    unverifiedAreas.push(
      "No baseline.test command configured; previous application compatibility could not be verified.",
    );
  }
  if (!config.candidate.test) {
    unverifiedAreas.push(
      "No candidate.test command configured; candidate application compatibility could not be verified.",
    );
  }
  if (config.assertions.length === 0) {
    unverifiedAreas.push(
      "No data integrity assertions configured; domain row preservation was not asserted.",
    );
  }

  let container: PostgresContainerHandle | undefined;
  let serverVersion: string | undefined;

  const finishReport = (result: RolloutResult, exitCode: ExitCode): RolloutCheckReport => {
    unverifiedAreas.push(STAGE_SCOPE_NOTE);
    const finishedAtDate = new Date();
    return {
      reportSchemaVersion: "1",
      toolVersion: getToolVersion(),
      runId,
      startedAt: startedAtDate.toISOString(),
      finishedAt: finishedAtDate.toISOString(),
      durationMs: Math.max(0, finishedAtDate.getTime() - startedAtMs),
      result,
      exitCode,
      postgres: {
        image: config.postgresImage,
        ...(serverVersion !== undefined ? { serverVersion } : {}),
      },
      stages,
      assertions: assertionsReport,
      errors,
      unverifiedAreas,
    };
  };

  try {
    const activeContainer = await startPostgresContainer({
      image: config.postgresImage,
      startupTimeoutMs: config.timeouts.containerStartMs,
      redactor,
      runId,
      ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
    });
    container = activeContainer;
    serverVersion = activeContainer.serverVersion;

    const adminClient = activeContainer.createAdminClient();
    await adminClient.connect();

    try {
      // =========================================================================
      // Scenario A: Baseline Verification
      // =========================================================================
      const dbA = await createIsolatedDatabase(
        adminClient,
        "a",
        (name) => activeContainer.buildConnectionInfo(name),
      );

      let baselineValid = true;
      try {
        const baseMigrateProc = await runSubprocess({
          spec: config.baseline.migrate,
          connection: dbA,
          databaseUrlVar: config.env.databaseUrlVar,
          passThroughEnv: config.env.passThrough,
          scenarioName: "baseline",
          redactor,
          ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
        });

        if (!baseMigrateProc.success) {
          const pgErr = await observeProcessPgError(container, dbA.dbName, baseMigrateProc, redactor);
          stages.baselineMigration = {
            status: "FAIL",
            durationMs: baseMigrateProc.durationMs,
            summary: baseMigrateProc.timedOut
              ? "Baseline migration timed out"
              : "Baseline migration failed",
            exitCode: baseMigrateProc.exitCode,
            timedOut: baseMigrateProc.timedOut,
            ...(includeOutput ? { stdout: baseMigrateProc.stdout, stderr: baseMigrateProc.stderr } : {}),
            ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
          };
          errors.push(
            buildSubprocessErrorDiagnostic(
              "baselineMigration",
              "Baseline migration",
              baseMigrateProc,
              pgErr,
              includeOutput,
            ),
          );
          baselineValid = false;
        } else {
          const fixtureRes = await loadSqlFixtures(
            dbA,
            config.fixtures,
            config.timeouts.migrateMs,
            redactor,
          );
          if (!fixtureRes.success) {
            stages.baselineMigration = {
              status: "FAIL",
              durationMs: baseMigrateProc.durationMs + fixtureRes.durationMs,
              summary: fixtureRes.errorMessage ?? "Baseline fixture loading failed",
              ...(fixtureRes.postgresError !== undefined
                ? { postgresError: fixtureRes.postgresError }
                : {}),
            };
            errors.push({
              stage: "fixtures",
              summary: fixtureRes.errorMessage ?? "Baseline fixture loading failed",
              ...(fixtureRes.postgresError !== undefined
                ? { postgresError: fixtureRes.postgresError }
                : {}),
            });
            baselineValid = false;
          } else {
            stages.baselineMigration = {
              status: "PASS",
              durationMs: baseMigrateProc.durationMs + fixtureRes.durationMs,
              summary:
                fixtureRes.filesLoaded > 0
                  ? `Applied baseline migrations and ${fixtureRes.filesLoaded} fixture file(s)`
                  : "Applied baseline migrations",
            };
          }
        }

        if (baselineValid && config.baseline.test) {
          const baseTestProc = await runSubprocess({
            spec: config.baseline.test,
            connection: dbA,
            databaseUrlVar: config.env.databaseUrlVar,
            passThroughEnv: config.env.passThrough,
            scenarioName: "baseline",
            redactor,
            ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
          });

          if (!baseTestProc.success) {
            const pgErr = await observeProcessPgError(container, dbA.dbName, baseTestProc, redactor);
            stages.baselineApplication = {
              status: "FAIL",
              durationMs: baseTestProc.durationMs,
              summary: baseTestProc.timedOut
                ? "Baseline application test timed out"
                : "Baseline application test failed",
              exitCode: baseTestProc.exitCode,
              timedOut: baseTestProc.timedOut,
              ...(includeOutput ? { stdout: baseTestProc.stdout, stderr: baseTestProc.stderr } : {}),
              ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
            };
            errors.push(
              buildSubprocessErrorDiagnostic(
                "baselineApplication",
                "Baseline application test",
                baseTestProc,
                pgErr,
                includeOutput,
              ),
            );
            baselineValid = false;
          } else {
            stages.baselineApplication = {
              status: "PASS",
              durationMs: baseTestProc.durationMs,
              summary: "Baseline application tests passed",
            };
          }
        } else if (baselineValid) {
          stages.baselineApplication = createSkippedStage("No baseline.test configured");
        }

        const baselineAssertions = config.assertions.filter((a) => a.when === "both");
        if (baselineValid && baselineAssertions.length > 0) {
          const baseAssertRes = await runSqlAssertions(
            dbA,
            baselineAssertions,
            config.timeouts.assertionMs,
            redactor,
          );
          if (!baseAssertRes.success) {
            for (const item of baseAssertRes.results) {
              assertionsReport.push(item);
            }
            const failedNames = baseAssertRes.results
              .filter((r) => r.status === "FAIL")
              .map((r) => r.name)
              .join(", ");
            stages.dataIntegrity = {
              status: "FAIL",
              durationMs: baseAssertRes.durationMs,
              summary: `Baseline assertion(s) failed: ${failedNames}`,
              ...(baseAssertRes.firstPostgresError !== undefined
                ? { postgresError: baseAssertRes.firstPostgresError }
                : {}),
            };
            errors.push({
              stage: "dataIntegrity",
              summary: `Baseline assertion check failed: ${failedNames}`,
              ...(baseAssertRes.firstPostgresError !== undefined
                ? { postgresError: baseAssertRes.firstPostgresError }
                : {}),
            });
            baselineValid = false;
          }
        }
      } finally {
        await dropIsolatedDatabase(adminClient, dbA.dbName).catch(() => undefined);
      }

      if (!baselineValid) {
        if (options.abortSignal?.aborted) {
          return finishReport("INFRASTRUCTURE_ERROR", 2);
        }
        stages.candidateMigration = createSkippedStage("Skipped because baseline verification failed");
        if (stages.dataIntegrity.status === "SKIPPED") {
          stages.dataIntegrity = createSkippedStage("Skipped because baseline verification failed");
        }
        stages.previousAppCompatibility = createSkippedStage(
          "Skipped because baseline verification failed",
        );
        stages.candidateAppCompatibility = createSkippedStage(
          "Skipped because baseline verification failed",
        );
        unverifiedAreas.push(
          "Candidate migration, data integrity, and compatibility scenarios were skipped due to invalid baseline.",
        );
        return finishReport("INVALID_BASELINE", 2);
      }

      // =========================================================================
      // Scenario B: Backward Compatibility (Candidate Migration + Assertions + Old App)
      // =========================================================================
      const dbB = await createIsolatedDatabase(
        adminClient,
        "b",
        (name) => activeContainer.buildConnectionInfo(name),
      );

      let candidateMigrationOk = false;
      let backwardCompatFailed = false;
      let dataIntegrityFailed = false;

      try {
        const replayBaseB = await runSubprocess({
          spec: config.baseline.migrate,
          connection: dbB,
          databaseUrlVar: config.env.databaseUrlVar,
          passThroughEnv: config.env.passThrough,
          scenarioName: "backward-compatibility-setup",
          redactor,
          ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
        });
        if (!replayBaseB.success) {
          const pgErr = await observeProcessPgError(container, dbB.dbName, replayBaseB, redactor);
          errors.push({
            stage: "infrastructure",
            summary:
              "Baseline migration replay failed in Scenario B (migrations may be non-deterministic or mutate cluster-global state).",
            ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
          });
          return finishReport("INFRASTRUCTURE_ERROR", 2);
        }

        const replayFixturesB = await loadSqlFixtures(
          dbB,
          config.fixtures,
          config.timeouts.migrateMs,
          redactor,
        );
        if (!replayFixturesB.success) {
          errors.push({
            stage: "infrastructure",
            summary: `Fixture replay failed in Scenario B: ${replayFixturesB.errorMessage ?? "unknown error"}`,
            ...(replayFixturesB.postgresError !== undefined
              ? { postgresError: replayFixturesB.postgresError }
              : {}),
          });
          return finishReport("INFRASTRUCTURE_ERROR", 2);
        }

        const candMigrateProc = await runSubprocess({
          spec: config.candidate.migrate,
          connection: dbB,
          databaseUrlVar: config.env.databaseUrlVar,
          passThroughEnv: config.env.passThrough,
          scenarioName: "backward-compatibility",
          redactor,
          ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
        });

        if (!candMigrateProc.success) {
          const pgErr = await observeProcessPgError(container, dbB.dbName, candMigrateProc, redactor);
          stages.candidateMigration = {
            status: "FAIL",
            durationMs: candMigrateProc.durationMs,
            summary: candMigrateProc.timedOut
              ? "Candidate migration timed out"
              : "Candidate migration failed",
            exitCode: candMigrateProc.exitCode,
            timedOut: candMigrateProc.timedOut,
            ...(includeOutput ? { stdout: candMigrateProc.stdout, stderr: candMigrateProc.stderr } : {}),
            ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
          };
          errors.push(
            buildSubprocessErrorDiagnostic(
              "candidateMigration",
              "Candidate migration",
              candMigrateProc,
              pgErr,
              includeOutput,
            ),
          );
        } else {
          candidateMigrationOk = true;
          stages.candidateMigration = {
            status: "PASS",
            durationMs: candMigrateProc.durationMs,
            summary: "Candidate migration succeeded",
          };

          if (config.assertions.length > 0) {
            const postAssertions = await runSqlAssertions(
              dbB,
              config.assertions,
              config.timeouts.assertionMs,
              redactor,
            );
            assertionsReport.push(...postAssertions.results);

            if (!postAssertions.success) {
              dataIntegrityFailed = true;
              const failedList = postAssertions.results
                .filter((r) => r.status === "FAIL")
                .map((r) => r.name)
                .join(", ");
              stages.dataIntegrity = {
                status: "FAIL",
                durationMs: postAssertions.durationMs,
                summary: `Failed assertion(s): ${failedList}`,
                ...(postAssertions.firstPostgresError !== undefined
                  ? { postgresError: postAssertions.firstPostgresError }
                  : {}),
              };
              errors.push({
                stage: "dataIntegrity",
                summary: `Data integrity assertion(s) failed: ${failedList}`,
                ...(postAssertions.firstPostgresError !== undefined
                  ? { postgresError: postAssertions.firstPostgresError }
                  : {}),
              });
            } else {
              stages.dataIntegrity = {
                status: "PASS",
                durationMs: postAssertions.durationMs,
                summary: `All ${postAssertions.results.length} assertion(s) passed`,
              };
            }
          } else {
            stages.dataIntegrity = createSkippedStage("No data integrity assertions configured");
          }

          if (config.baseline.test) {
            const prevAppProc = await runSubprocess({
              spec: config.baseline.test,
              connection: dbB,
              databaseUrlVar: config.env.databaseUrlVar,
              passThroughEnv: config.env.passThrough,
              scenarioName: "backward-compatibility",
              redactor,
              ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
            });

            if (!prevAppProc.success) {
              backwardCompatFailed = true;
              const pgErr = await observeProcessPgError(container, dbB.dbName, prevAppProc, redactor);
              stages.previousAppCompatibility = {
                status: "FAIL",
                durationMs: prevAppProc.durationMs,
                summary: prevAppProc.timedOut
                  ? "Previous application test timed out"
                  : "Previous application test failed",
                exitCode: prevAppProc.exitCode,
                timedOut: prevAppProc.timedOut,
                ...(includeOutput ? { stdout: prevAppProc.stdout, stderr: prevAppProc.stderr } : {}),
                ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
              };
              errors.push(
                buildSubprocessErrorDiagnostic(
                  "previousAppCompatibility",
                  "Previous application test",
                  prevAppProc,
                  pgErr,
                  includeOutput,
                ),
              );
            } else {
              stages.previousAppCompatibility = {
                status: "PASS",
                durationMs: prevAppProc.durationMs,
                summary: "Previous application tests passed against candidate schema",
              };
            }
          } else {
            stages.previousAppCompatibility = createSkippedStage("No baseline.test configured");
          }
        }
      } finally {
        await dropIsolatedDatabase(adminClient, dbB.dbName).catch(() => undefined);
      }

      if (options.abortSignal?.aborted) {
        return finishReport("INFRASTRUCTURE_ERROR", 2);
      }

      if (!candidateMigrationOk) {
        stages.dataIntegrity = createSkippedStage("Skipped because candidate migration failed");
        stages.previousAppCompatibility = createSkippedStage(
          "Skipped because candidate migration failed",
        );
        stages.candidateAppCompatibility = createSkippedStage(
          "Skipped because candidate migration failed",
        );
        unverifiedAreas.push(
          "Data integrity and application compatibility scenarios were skipped because candidate migration failed.",
        );
        return finishReport("MIGRATION_FAILED", 1);
      }

      // =========================================================================
      // Scenario C: Candidate Compatibility (Fresh DB -> Baseline -> Fixtures -> Candidate -> Candidate App)
      // =========================================================================
      let candidateCompatFailed = false;

      if (config.candidate.test) {
        const dbC = await createIsolatedDatabase(
          adminClient,
          "c",
          (name) => activeContainer.buildConnectionInfo(name),
        );

        try {
          const replayBaseC = await runSubprocess({
            spec: config.baseline.migrate,
            connection: dbC,
            databaseUrlVar: config.env.databaseUrlVar,
            passThroughEnv: config.env.passThrough,
            scenarioName: "candidate-compatibility-setup",
            redactor,
            ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
          });
          if (!replayBaseC.success) {
            const pgErr = await observeProcessPgError(container, dbC.dbName, replayBaseC, redactor);
            errors.push({
              stage: "infrastructure",
              summary: "Baseline migration replay failed in Scenario C.",
              ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
            });
            return finishReport("INFRASTRUCTURE_ERROR", 2);
          }

          const replayFixturesC = await loadSqlFixtures(
            dbC,
            config.fixtures,
            config.timeouts.migrateMs,
            redactor,
          );
          if (!replayFixturesC.success) {
            errors.push({
              stage: "infrastructure",
              summary: `Fixture replay failed in Scenario C: ${replayFixturesC.errorMessage ?? "unknown error"}`,
              ...(replayFixturesC.postgresError !== undefined
                ? { postgresError: replayFixturesC.postgresError }
                : {}),
            });
            return finishReport("INFRASTRUCTURE_ERROR", 2);
          }

          const replayCandC = await runSubprocess({
            spec: config.candidate.migrate,
            connection: dbC,
            databaseUrlVar: config.env.databaseUrlVar,
            passThroughEnv: config.env.passThrough,
            scenarioName: "candidate-compatibility-setup",
            redactor,
            ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
          });
          if (!replayCandC.success) {
            const pgErr = await observeProcessPgError(container, dbC.dbName, replayCandC, redactor);
            errors.push({
              stage: "infrastructure",
              summary: "Candidate migration replay failed in Scenario C.",
              ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
            });
            return finishReport("INFRASTRUCTURE_ERROR", 2);
          }

          const candTestProc = await runSubprocess({
            spec: config.candidate.test,
            connection: dbC,
            databaseUrlVar: config.env.databaseUrlVar,
            passThroughEnv: config.env.passThrough,
            scenarioName: "candidate-compatibility",
            redactor,
            ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
          });

          if (!candTestProc.success) {
            candidateCompatFailed = true;
            const pgErr = await observeProcessPgError(container, dbC.dbName, candTestProc, redactor);
            stages.candidateAppCompatibility = {
              status: "FAIL",
              durationMs: candTestProc.durationMs,
              summary: candTestProc.timedOut
                ? "Candidate application test timed out"
                : "Candidate application test failed",
              exitCode: candTestProc.exitCode,
              timedOut: candTestProc.timedOut,
              ...(includeOutput ? { stdout: candTestProc.stdout, stderr: candTestProc.stderr } : {}),
              ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
            };
            errors.push(
              buildSubprocessErrorDiagnostic(
                "candidateAppCompatibility",
                "Candidate application test",
                candTestProc,
                pgErr,
                includeOutput,
              ),
            );
          } else {
            stages.candidateAppCompatibility = {
              status: "PASS",
              durationMs: candTestProc.durationMs,
              summary: "Candidate application tests passed against candidate schema",
            };
          }
        } finally {
          await dropIsolatedDatabase(adminClient, dbC.dbName).catch(() => undefined);
        }
      } else {
        stages.candidateAppCompatibility = createSkippedStage("No candidate.test configured");
      }

      if (options.abortSignal?.aborted) {
        return finishReport("INFRASTRUCTURE_ERROR", 2);
      }

      if (dataIntegrityFailed || backwardCompatFailed || candidateCompatFailed) {
        return finishReport("INCOMPATIBLE", 1);
      }

      return finishReport("COMPATIBLE", 0);
    } finally {
      await adminClient.end().catch(() => undefined);
    }
  } catch (err) {
    const rawMsg =
      err instanceof InfrastructureError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    errors.push({
      stage: "infrastructure",
      summary: redactor.redact(rawMsg),
    });
    return finishReport("INFRASTRUCTURE_ERROR", 2);
  } finally {
    if (container) {
      await container.stop();
    }
  }
}
