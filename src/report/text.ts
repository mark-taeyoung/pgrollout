import { SecretRedactor } from "../security/redactor.js";
import type { RolloutCheckReport, StageKey } from "./types.js";

const STAGE_LABELS: { key: StageKey; label: string }[] = [
  { key: "baselineMigration", label: "Baseline migration" },
  { key: "baselineApplication", label: "Baseline application" },
  { key: "candidateMigration", label: "Candidate migration" },
  { key: "dataIntegrity", label: "Data integrity" },
  { key: "previousAppCompatibility", label: "Previous application compatibility" },
  { key: "candidateAppCompatibility", label: "Candidate application compatibility" },
];

export function formatTextReport(
  report: RolloutCheckReport,
  options: { verbose?: boolean; redactor?: SecretRedactor } = {},
): string {
  const redactor = options.redactor ?? new SecretRedactor();
  const verbose = options.verbose ?? false;
  const lines: string[] = [];

  const pgMeta = report.postgres.serverVersion
    ? `${report.postgres.image} (PostgreSQL ${report.postgres.serverVersion})`
    : report.postgres.image;

  lines.push(`PG Rollout Check v${report.toolVersion}`);
  lines.push(`Target: ${pgMeta}`);
  lines.push("");

  for (const { key, label } of STAGE_LABELS) {
    const stage = report.stages[key];
    const paddedLabel = label.padEnd(36, " ");
    const statusText = stage.status.padEnd(7, " ");
    const timing = stage.status === "SKIPPED" ? "" : ` (${stage.durationMs}ms)`;
    lines.push(`${paddedLabel} ${statusText}${timing}`.trimEnd());
  }

  lines.push("");
  lines.push(`Result: ${report.result}`);

  if (report.errors.length > 0) {
    lines.push("");
    for (const err of report.errors) {
      lines.push(err.summary);
      if (err.postgresError) {
        if (err.postgresError.condition) {
          lines.push(`PostgreSQL error: ${err.postgresError.condition}`);
        }
        lines.push(`SQLSTATE: ${err.postgresError.sqlstate}`);
        if (err.postgresError.detail) {
          lines.push(`Detail: ${err.postgresError.detail}`);
        } else if (err.postgresError.message) {
          lines.push(`Detail: ${err.postgresError.message}`);
        }
      }
      if (verbose && err.subprocessOutput) {
        if (err.subprocessOutput.stdout) {
          lines.push("--- subprocess stdout ---");
          lines.push(err.subprocessOutput.stdout.trimEnd());
        }
        if (err.subprocessOutput.stderr) {
          lines.push("--- subprocess stderr ---");
          lines.push(err.subprocessOutput.stderr.trimEnd());
        }
      }
    }
  }

  if (report.assertions.length > 0) {
    lines.push("");
    lines.push("Assertions:");
    for (const assertion of report.assertions) {
      const detail = assertion.error ? ` - ${assertion.error}` : "";
      lines.push(
        `  [${assertion.status}] ${assertion.name} (${assertion.when}, ${assertion.durationMs}ms)${detail}`,
      );
    }
  }

  if (report.unverifiedAreas.length > 0) {
    lines.push("");
    lines.push("Unverified / Scope Notes:");
    for (const note of report.unverifiedAreas) {
      lines.push(`  - ${note}`);
    }
  }

  lines.push("");
  lines.push(`Duration: ${report.durationMs}ms (exit code: ${report.exitCode})`);

  return redactor.redact(lines.join("\n"));
}
