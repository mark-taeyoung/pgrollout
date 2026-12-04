import fs from "node:fs";
import { Client } from "pg";
import type { DatabaseConnectionInfo } from "../postgres/container.js";
import { extractPgErrorFromException, type PostgresErrorInfo } from "../postgres/sqlstate.js";
import type { SecretRedactor } from "../security/redactor.js";

export interface FixtureLoadResult {
  success: boolean;
  filesLoaded: number;
  durationMs: number;
  failedFile?: string;
  errorMessage?: string;
  postgresError?: PostgresErrorInfo;
}

export async function loadSqlFixtures(
  connection: DatabaseConnectionInfo,
  fixtureFiles: readonly string[],
  timeoutMs: number,
  redactor: SecretRedactor,
): Promise<FixtureLoadResult> {
  const startedAt = Date.now();
  if (fixtureFiles.length === 0) {
    return {
      success: true,
      filesLoaded: 0,
      durationMs: 0,
    };
  }

  const client = new Client({ connectionString: connection.connectionUri });
  let filesLoaded = 0;

  try {
    await client.connect();
    const safeTimeoutMs = Math.max(100, Math.floor(timeoutMs));
    await client.query(`SET statement_timeout = ${safeTimeoutMs}`);

    for (const filePath of fixtureFiles) {
      let sqlText: string;
      try {
        sqlText = fs.readFileSync(filePath, "utf8");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          success: false,
          filesLoaded,
          durationMs: Date.now() - startedAt,
          failedFile: filePath,
          errorMessage: `Failed to read fixture file '${filePath}': ${redactor.redact(msg)}`,
        };
      }

      if (sqlText.trim().length === 0) {
        filesLoaded += 1;
        continue;
      }

      try {
        await client.query(sqlText);
        filesLoaded += 1;
      } catch (err) {
        const pgErr = extractPgErrorFromException(err, redactor);
        const rawMsg = err instanceof Error ? err.message : String(err);
        return {
          success: false,
          filesLoaded,
          durationMs: Date.now() - startedAt,
          failedFile: filePath,
          errorMessage: `Fixture SQL error in '${filePath}': ${redactor.redact(rawMsg)}`,
          ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
        };
      }
    }

    return {
      success: true,
      filesLoaded,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    const pgErr = extractPgErrorFromException(err, redactor);
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      filesLoaded,
      durationMs: Date.now() - startedAt,
      errorMessage: `Failed to connect for fixture loading: ${redactor.redact(rawMsg)}`,
      ...(pgErr !== undefined ? { postgresError: pgErr } : {}),
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}
