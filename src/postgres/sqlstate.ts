import type { SecretRedactor } from "../security/redactor.js";

export interface PostgresErrorInfo {
  sqlstate: string;
  condition?: string;
  message: string;
  detail?: string;
  table?: string;
  column?: string;
  constraint?: string;
}

/**
 * Official PostgreSQL Appendix A SQLSTATE error condition mapping.
 * Covers class 0A, 22, 23, 25, 28, 2B, 3D, 40, 42, 53, 55, 57, 58 codes commonly
 * encountered during schema migrations and application compatibility checks.
 */
const SQLSTATE_CONDITIONS: Readonly<Record<string, string>> = {
  "0A000": "feature_not_supported",
  "22001": "string_data_right_truncation",
  "22003": "numeric_value_out_of_range",
  "22004": "null_value_not_allowed",
  "22007": "invalid_datetime_format",
  "22008": "datetime_field_overflow",
  "22012": "division_by_zero",
  "22023": "invalid_parameter_value",
  "22P02": "invalid_text_representation",
  "23000": "integrity_constraint_violation",
  "23001": "restrict_violation",
  "23502": "not_null_violation",
  "23503": "foreign_key_violation",
  "23505": "unique_violation",
  "23514": "check_violation",
  "23P01": "exclusion_violation",
  "25001": "active_sql_transaction",
  "25006": "read_only_sql_transaction",
  "25P02": "in_failed_sql_transaction",
  "28000": "invalid_authorization_specification",
  "28P01": "invalid_password",
  "2B000": "dependent_privilege_descriptors_still_exist",
  "2BP01": "dependent_objects_still_exist",
  "3D000": "invalid_catalog_name",
  "3F000": "invalid_schema_name",
  "40001": "serialization_failure",
  "40P01": "deadlock_detected",
  "42000": "syntax_error_or_access_rule_violation",
  "42501": "insufficient_privilege",
  "42601": "syntax_error",
  "42602": "invalid_name",
  "42622": "name_too_long",
  "42701": "duplicate_column",
  "42702": "ambiguous_column",
  "42703": "undefined_column",
  "42704": "undefined_object",
  "42710": "duplicate_object",
  "42712": "duplicate_alias",
  "42723": "duplicate_function",
  "42803": "grouping_error",
  "42804": "datatype_mismatch",
  "42809": "wrong_object_type",
  "42830": "invalid_foreign_key",
  "42846": "cannot_coerce",
  "42883": "undefined_function",
  "42939": "reserved_name",
  "42P01": "undefined_table",
  "42P02": "undefined_parameter",
  "42P04": "duplicate_database",
  "42P05": "duplicate_prepared_statement",
  "42P06": "duplicate_schema",
  "42P07": "duplicate_table",
  "42P10": "invalid_column_reference",
  "42P12": "invalid_database_definition",
  "42P16": "invalid_table_definition",
  "42P17": "invalid_object_definition",
  "42P18": "indeterminate_datatype",
  "53100": "disk_full",
  "53200": "out_of_memory",
  "53300": "too_many_connections",
  "55006": "object_in_use",
  "55P03": "lock_not_available",
  "57014": "query_canceled",
  "57P01": "admin_shutdown",
  "57P03": "cannot_connect_now",
  "58030": "io_error",
};

export function lookupSqlStateCondition(sqlstate: string): string | undefined {
  return SQLSTATE_CONDITIONS[sqlstate.toUpperCase()];
}

export function isValidSqlStateCode(code: string): boolean {
  return /^[0-9A-Z]{5}$/.test(code) && code !== "00000";
}

interface PgLikeError {
  code?: unknown;
  message?: unknown;
  detail?: unknown;
  table?: unknown;
  column?: unknown;
  constraint?: unknown;
}

export function extractPgErrorFromException(
  err: unknown,
  redactor?: SecretRedactor,
): PostgresErrorInfo | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  const pgErr = err as PgLikeError;
  if (typeof pgErr.code !== "string" || !isValidSqlStateCode(pgErr.code)) {
    return undefined;
  }

  const sqlstate = pgErr.code.toUpperCase();
  const condition = lookupSqlStateCondition(sqlstate);
  const rawMessage = typeof pgErr.message === "string" ? pgErr.message : "PostgreSQL error";
  const message = redactor ? redactor.redact(rawMessage) : rawMessage;

  const info: PostgresErrorInfo = {
    sqlstate,
    ...(condition !== undefined ? { condition } : {}),
    message,
  };

  if (typeof pgErr.detail === "string" && pgErr.detail.length > 0) {
    info.detail = redactor ? redactor.redact(pgErr.detail) : pgErr.detail;
  }
  if (typeof pgErr.table === "string" && pgErr.table.length > 0) {
    info.table = pgErr.table;
  }
  if (typeof pgErr.column === "string" && pgErr.column.length > 0) {
    info.column = pgErr.column;
  }
  if (typeof pgErr.constraint === "string" && pgErr.constraint.length > 0) {
    info.constraint = pgErr.constraint;
  }

  return info;
}

const EXPLICIT_SQLSTATE_PATTERNS: readonly RegExp[] = [
  /\bSQLSTATE(?:\s*[:=]\s*|\s+)([0-9A-Z]{5})\b/i,
  /\bcode\s*:\s*['"]([0-9A-Z]{5})['"]/i,
  /\bERROR:\s+([0-9A-Z]{5}):/,
];

export function extractPgErrorFromOutput(
  output: string,
  redactor?: SecretRedactor,
): PostgresErrorInfo | undefined {
  const cleaned = redactor ? redactor.redact(output) : output;
  for (const pattern of EXPLICIT_SQLSTATE_PATTERNS) {
    const match = pattern.exec(cleaned);
    const code = match?.[1]?.toUpperCase();
    if (code && isValidSqlStateCode(code)) {
      const condition = lookupSqlStateCondition(code);
      const lines = cleaned.split(/\r?\n/);
      const matchedLine = lines.find((line) => line.toUpperCase().includes(code))?.trim();
      return {
        sqlstate: code,
        ...(condition !== undefined ? { condition } : {}),
        message: matchedLine && matchedLine.length > 0 ? matchedLine : `PostgreSQL SQLSTATE ${code}`,
      };
    }
  }
  return undefined;
}
