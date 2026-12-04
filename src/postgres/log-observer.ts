import { SecretRedactor } from "../security/redactor.js";
import {
  isValidSqlStateCode,
  lookupSqlStateCondition,
  type PostgresErrorInfo,
} from "./sqlstate.js";

const LOG_HEADER_REGEX = /^\[pgrollout:([^:\]]*):([0-9A-Z]{5})\]\s+(ERROR|FATAL|PANIC):\s+(.*)$/;
const LOG_CONTINUATION_REGEX = /^\[pgrollout:([^:\]]*):([0-9A-Z]{5})\]\s+DETAIL:\s+(.*)$/;

export interface ObservedPostgresError extends PostgresErrorInfo {
  database: string;
  severity: "ERROR" | "FATAL" | "PANIC";
}

export class PostgresLogObserver {
  private readonly errorsByDatabase = new Map<string, ObservedPostgresError[]>();
  private readonly waitersByDatabase = new Map<string, (() => void)[]>();
  private readonly redactor: SecretRedactor;
  private buffer = "";
  private readonly lastErrorByDb = new Map<string, ObservedPostgresError>();

  public constructor(redactor: SecretRedactor) {
    this.redactor = redactor;
  }

  public ingestChunk(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      this.ingestLine(line);
    }
  }

  public flush(): void {
    if (this.buffer.length > 0) {
      this.ingestLine(this.buffer);
      this.buffer = "";
    }
  }

  public ingestLine(rawLine: string): void {
    const cleanLine = this.redactor.redact(rawLine.trim());

    const headerMatch = LOG_HEADER_REGEX.exec(cleanLine);
    if (headerMatch) {
      const dbName = headerMatch[1] ?? "";
      const sqlstate = (headerMatch[2] ?? "").toUpperCase();
      const severity = headerMatch[3] as "ERROR" | "FATAL" | "PANIC";
      const message = (headerMatch[4] ?? "").trim();

      if (!dbName || !isValidSqlStateCode(sqlstate)) {
        return;
      }

      const condition = lookupSqlStateCondition(sqlstate);
      const entry: ObservedPostgresError = {
        database: dbName,
        severity,
        sqlstate,
        ...(condition !== undefined ? { condition } : {}),
        message,
      };

      const existing = this.errorsByDatabase.get(dbName) ?? [];
      existing.push(entry);
      this.errorsByDatabase.set(dbName, existing);
      this.lastErrorByDb.set(dbName, entry);

      const waiters = this.waitersByDatabase.get(dbName);
      if (waiters && waiters.length > 0) {
        this.waitersByDatabase.delete(dbName);
        for (const notify of waiters) {
          notify();
        }
      }
      return;
    }

    const detailMatch = LOG_CONTINUATION_REGEX.exec(cleanLine);
    if (detailMatch) {
      const dbName = detailMatch[1] ?? "";
      const detail = (detailMatch[3] ?? "").trim();
      const last = this.lastErrorByDb.get(dbName);
      if (last && detail.length > 0 && last.detail === undefined) {
        last.detail = detail;
      }
    }
  }

  public getErrorsForDatabase(dbName: string): ObservedPostgresError[] {
    this.flush();
    return [...(this.errorsByDatabase.get(dbName) ?? [])];
  }

  public getLatestErrorForDatabase(dbName: string): PostgresErrorInfo | undefined {
    const errors = this.getErrorsForDatabase(dbName);
    const last = errors.at(-1);
    if (!last) {
      return undefined;
    }
    return {
      sqlstate: last.sqlstate,
      ...(last.condition !== undefined ? { condition: last.condition } : {}),
      message: last.message,
      ...(last.detail !== undefined ? { detail: last.detail } : {}),
    };
  }

  public async waitForLatestErrorForDatabase(
    dbName: string,
    timeoutMs = 250,
  ): Promise<PostgresErrorInfo | undefined> {
    const immediate = this.getLatestErrorForDatabase(dbName);
    if (immediate !== undefined) {
      return immediate;
    }

    await new Promise<void>((resolve) => {
      const waiters = this.waitersByDatabase.get(dbName) ?? [];
      let done = false;

      const finish = (): void => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(() => {
        const list = this.waitersByDatabase.get(dbName);
        if (list) {
          const filtered = list.filter((fn) => fn !== finish);
          if (filtered.length === 0) {
            this.waitersByDatabase.delete(dbName);
          } else {
            this.waitersByDatabase.set(dbName, filtered);
          }
        }
        finish();
      }, timeoutMs);
      timer.unref();

      waiters.push(finish);
      this.waitersByDatabase.set(dbName, waiters);
    });

    return this.getLatestErrorForDatabase(dbName);
  }
}
