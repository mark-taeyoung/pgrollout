import type { AssertionEvaluationResult } from "../engine/assertions.js";
import type { PostgresErrorInfo } from "../postgres/sqlstate.js";

export type ReportSchemaVersion = "1";

export type StageStatus = "PASS" | "FAIL" | "SKIPPED";

export type RolloutResult =
  | "COMPATIBLE"
  | "INCOMPATIBLE"
  | "MIGRATION_FAILED"
  | "INVALID_BASELINE"
  | "CONFIG_ERROR"
  | "INFRASTRUCTURE_ERROR";

export type ExitCode = 0 | 1 | 2;

export type StageKey =
  | "baselineMigration"
  | "baselineApplication"
  | "candidateMigration"
  | "dataIntegrity"
  | "previousAppCompatibility"
  | "candidateAppCompatibility";

export interface StageReport {
  status: StageStatus;
  durationMs: number;
  summary: string;
  exitCode?: number | null;
  timedOut?: boolean;
  stdout?: string;
  stderr?: string;
  postgresError?: PostgresErrorInfo;
}

export interface DiagnosticError {
  stage: StageKey | "configuration" | "infrastructure" | "fixtures";
  summary: string;
  timedOut?: boolean;
  exitCode?: number | null;
  postgresError?: PostgresErrorInfo;
  subprocessOutput?: {
    stdout?: string;
    stderr?: string;
  };
}

export interface RolloutCheckReport {
  reportSchemaVersion: ReportSchemaVersion;
  toolVersion: string;
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  result: RolloutResult;
  exitCode: ExitCode;
  postgres: {
    image: string;
    serverVersion?: string;
  };
  stages: Record<StageKey, StageReport>;
  assertions: AssertionEvaluationResult[];
  errors: DiagnosticError[];
  unverifiedAreas: string[];
}

export function createSkippedStage(summary: string): StageReport {
  return {
    status: "SKIPPED",
    durationMs: 0,
    summary,
  };
}
