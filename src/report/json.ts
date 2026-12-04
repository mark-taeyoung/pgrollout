import { SecretRedactor } from "../security/redactor.js";
import type { RolloutCheckReport } from "./types.js";

export function formatJsonReport(
  report: RolloutCheckReport,
  redactor: SecretRedactor = new SecretRedactor(),
): string {
  const serialized = JSON.stringify(report, null, 2);
  return redactor.redact(serialized);
}
