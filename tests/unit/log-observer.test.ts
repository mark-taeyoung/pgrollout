import { describe, expect, it } from "vitest";
import { PostgresLogObserver } from "../../src/postgres/log-observer.js";
import { SecretRedactor } from "../../src/security/redactor.js";

describe("PostgresLogObserver", () => {
  it("parses per-database SQLSTATE errors across chunk boundaries and isolates databases", () => {
    const redactor = new SecretRedactor();
    redactor.registerSecret("secret_pw");
    const observer = new PostgresLogObserver(redactor);

    observer.ingestChunk("[pgrollout:pgrc_a_1111:00000] LOG:  database system is ready\n");
    observer.ingestChunk("  [pgrollout:pgrc_b_2222:42703] ERROR:  column ");
    observer.ingestChunk('"legacy_name" does not exist\n');
    observer.ingestChunk(
      "[pgrollout:pgrc_b_2222:42703] DETAIL:  Failed with postgres://u:secret_pw@h:5432/db\n",
    );
    observer.ingestChunk("[pgrollout:pgrc_c_3333:23505] ERROR:  duplicate key value\n");

    const bErrors = observer.getErrorsForDatabase("pgrc_b_2222");
    expect(bErrors).toHaveLength(1);
    expect(bErrors[0]).toMatchObject({
      database: "pgrc_b_2222",
      sqlstate: "42703",
      condition: "undefined_column",
      message: 'column "legacy_name" does not exist',
    });
    expect(bErrors[0]?.detail).not.toContain("secret_pw");

    expect(observer.getErrorsForDatabase("pgrc_a_1111")).toHaveLength(0);
    expect(observer.getLatestErrorForDatabase("pgrc_c_3333")).toMatchObject({
      sqlstate: "23505",
      condition: "unique_violation",
    });
  });

  it("waitForLatestErrorForDatabase resolves immediately if present or awaits async log arrival", async () => {
    const redactor = new SecretRedactor();
    const observer = new PostgresLogObserver(redactor);

    observer.ingestChunk("[pgrollout:pgrc_a_1:42P01] ERROR:  relation does not exist\n");
    const immediate = await observer.waitForLatestErrorForDatabase("pgrc_a_1", 100);
    expect(immediate?.sqlstate).toBe("42P01");

    setTimeout(() => {
      observer.ingestChunk('[pgrollout:pgrc_b_2:42703] ERROR:  column "x" does not exist\n');
    }, 20);

    const asyncHit = await observer.waitForLatestErrorForDatabase("pgrc_b_2", 300);
    expect(asyncHit?.sqlstate).toBe("42703");
    expect(asyncHit?.condition).toBe("undefined_column");

    const none = await observer.waitForLatestErrorForDatabase("pgrc_missing", 30);
    expect(none).toBeUndefined();
  });
});
