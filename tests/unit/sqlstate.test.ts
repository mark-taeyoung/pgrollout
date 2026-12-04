import { describe, expect, it } from "vitest";
import {
  extractPgErrorFromException,
  extractPgErrorFromOutput,
  isValidSqlStateCode,
  lookupSqlStateCondition,
} from "../../src/postgres/sqlstate.js";
import { SecretRedactor } from "../../src/security/redactor.js";

describe("sqlstate helpers", () => {
  it("maps official PostgreSQL SQLSTATE codes and returns undefined for unknown codes", () => {
    expect(lookupSqlStateCondition("42703")).toBe("undefined_column");
    expect(lookupSqlStateCondition("42p01")).toBe("undefined_table");
    expect(lookupSqlStateCondition("23502")).toBe("not_null_violation");
    expect(lookupSqlStateCondition("23505")).toBe("unique_violation");
    expect(lookupSqlStateCondition("23503")).toBe("foreign_key_violation");
    expect(lookupSqlStateCondition("99999")).toBeUndefined();
  });

  it("validates 5-character SQLSTATE codes and rejects 00000", () => {
    expect(isValidSqlStateCode("42703")).toBe(true);
    expect(isValidSqlStateCode("00000")).toBe(false);
    expect(isValidSqlStateCode("4270")).toBe(false);
  });

  it("extracts PostgreSQL DatabaseError properties with secret redaction", () => {
    const redactor = new SecretRedactor();
    redactor.registerSecret("topsecret123");

    const info = extractPgErrorFromException(
      {
        code: "23505",
        message: 'duplicate key value violates unique constraint "users_email_key"',
        detail: "Key (email)=(topsecret123@example.com) already exists.",
        table: "users",
        constraint: "users_email_key",
      },
      redactor,
    );

    expect(info).toEqual({
      sqlstate: "23505",
      condition: "unique_violation",
      message: 'duplicate key value violates unique constraint "users_email_key"',
      detail: "Key (email)=([REDACTED]@example.com) already exists.",
      table: "users",
      constraint: "users_email_key",
    });
  });

  it("extracts explicit SQLSTATE conservatively from subprocess output without guessing", () => {
    expect(
      extractPgErrorFromOutput("QueryFailedError: SQLSTATE 42703 column does not exist"),
    ).toMatchObject({
      sqlstate: "42703",
      condition: "undefined_column",
    });

    expect(extractPgErrorFromOutput("AssertionError: expected 1 to be 2")).toBeUndefined();
  });
});
