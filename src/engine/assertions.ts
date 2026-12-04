import { Client } from "pg";
import type { ResolvedAssertionSpec } from "../config/schema.js";
import type { DatabaseConnectionInfo } from "../postgres/container.js";
import { extractPgErrorFromException, type PostgresErrorInfo } from "../postgres/sqlstate.js";
import type { SecretRedactor } from "../security/redactor.js";

export interface AssertionEvaluationResult {
  name: string;
  description?: string;
  when: "after-candidate" | "both";
  status: "PASS" | "FAIL";
  expected: boolean;
  actual?: boolean;
  durationMs: number;
  error?: string;
  postgresError?: PostgresErrorInfo;
}

export interface AssertionBatchResult {
  success: boolean;
  durationMs: number;
  results: AssertionEvaluationResult[];
  firstPostgresError?: PostgresErrorInfo;
}

export async function runSqlAssertions(
  connection: DatabaseConnectionInfo,
  assertions: readonly ResolvedAssertionSpec[],
  timeoutMs: number,
  redactor: SecretRedactor,
): Promise<AssertionBatchResult> {
  const batchStart = Date.now();
  if (assertions.length === 0) {
    return {
      success: true,
      durationMs: 0,
      results: [],
    };
  }

  const results: AssertionEvaluationResult[] = [];
  const safeTimeoutMs = Math.max(100, Math.floor(timeoutMs));
  let firstPostgresError: PostgresErrorInfo | undefined;

  const client = new Client({ connectionString: connection.connectionUri });
  try {
    await client.connect();

    for (const assertion of assertions) {
      const start = Date.now();
      let inTransaction = false;

      try {
        await client.query("BEGIN TRANSACTION READ ONLY");
        inTransaction = true;
        await client.query(`SET LOCAL statement_timeout = ${safeTimeoutMs}`);

        const queryResult: unknown = await client.query({
          text: assertion.sql,
          rowMode: "array",
        });

        if (Array.isArray(queryResult)) {
          results.push({
            name: assertion.name,
            ...(assertion.description !== undefined ? { description: assertion.description } : {}),
            when: assertion.when,
            status: "FAIL",
            expected: assertion.expect,
            durationMs: Date.now() - start,
            error: "Assertion SQL must execute a single statement returning one boolean cell.",
          });
          continue;
        }

        const singleResult = queryResult as {
          rows: unknown[][];
          fields: { name: string }[];
        };

        if (singleResult.rows.length !== 1 || singleResult.fields.length !== 1) {
          results.push({
            name: assertion.name,
            ...(assertion.description !== undefined ? { description: assertion.description } : {}),
            when: assertion.when,
            status: "FAIL",
            expected: assertion.expect,
            durationMs: Date.now() - start,
            error: `Assertion must return exactly 1 row and 1 column (got ${singleResult.rows.length} row(s), ${singleResult.fields.length} column(s)).`,
          });
          continue;
        }

        const firstRow = singleResult.rows[0];
        const value = firstRow?.[0];
        if (typeof value !== "boolean") {
          const received = value === null ? "null" : typeof value;
          results.push({
            name: assertion.name,
            ...(assertion.description !== undefined ? { description: assertion.description } : {}),
            when: assertion.when,
            status: "FAIL",
            expected: assertion.expect,
            durationMs: Date.now() - start,
            error: `Assertion must return a boolean value (TRUE/FALSE), got ${received}.`,
          });
          continue;
        }

        const passed = value === assertion.expect;
        results.push({
          name: assertion.name,
          ...(assertion.description !== undefined ? { description: assertion.description } : {}),
          when: assertion.when,
          status: passed ? "PASS" : "FAIL",
          expected: assertion.expect,
          actual: value,
          durationMs: Date.now() - start,
          ...(!passed
            ? { error: `Expected ${assertion.expect}, but query returned ${value}.` }
            : {}),
        });
      } catch (err) {
        const pgErr = extractPgErrorFromException(err, redactor);
        if (pgErr && !firstPostgresError) {
          firstPostgresError = pgErr;
        }
        const rawMsg = err instanceof Error ? err.message : String(err);
        results.push({
          name: assertion.name,
          ...(assertion.description !== undefined ? { description: assertion.description } : {}),
          when: assertion.when,
          status: "FAIL",
          expected: assertion.expect,
          durationMs: Date.now() - start,
          error: redactor.redact(rawMsg),
          ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
        });
      } finally {
        if (inTransaction) {
          await client.query("ROLLBACK").catch(() => undefined);
        }
      }
    }
  } catch (err) {
    const pgErr = extractPgErrorFromException(err, redactor);
    if (pgErr && !firstPostgresError) {
      firstPostgresError = pgErr;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    for (const remaining of assertions.slice(results.length)) {
      results.push({
        name: remaining.name,
        ...(remaining.description !== undefined ? { description: remaining.description } : {}),
        when: remaining.when,
        status: "FAIL",
        expected: remaining.expect,
        durationMs: 0,
        error: `Assertion connection error: ${redactor.redact(rawMsg)}`,
        ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
      });
    }
  } finally {
    await client.end().catch(() => undefined);
  }

  return {
    success: results.every((r) => r.status === "PASS"),
    durationMs: Date.now() - batchStart,
    results,
    ...(firstPostgresError !== undefined ? { firstPostgresError } : {}),
  };
}
