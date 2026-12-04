import { describe, expect, it } from "vitest";
import { SecretRedactor } from "../../src/security/redactor.js";

describe("SecretRedactor", () => {
  it("redacts registered passwords, URL-encoded forms, and connection URIs", () => {
    const redactor = new SecretRedactor();
    const secretPw = "p@ss/w0rd+secret=123!";
    const uri = `postgresql://pgrc_user:${encodeURIComponent(secretPw)}@127.0.0.1:5432/pgrc_b_1234`;
    redactor.registerConnectionUri(uri);

    const input = [
      `Connecting to ${uri}`,
      `PGPASSWORD=${secretPw}`,
      `Encoded=${encodeURIComponent(secretPw)}`,
    ].join("\n");

    const redacted = redactor.redact(input);
    expect(redacted).not.toContain(secretPw);
    expect(redacted).not.toContain(encodeURIComponent(secretPw));
    expect(redacted).not.toContain(uri);
    expect(redacted).toContain("[REDACTED]");
  });

  it("redacts generic postgres credential URIs, Bearer tokens, and password assignments", () => {
    const redactor = new SecretRedactor();
    const input =
      "Error connecting postgres://admin:super_secret_pw@db.internal:5432/prod with Authorization: Bearer tok_live_abc123456 and password='my_secret_value'";

    const redacted = redactor.redact(input);
    expect(redacted).not.toContain("super_secret_pw");
    expect(redacted).not.toContain("tok_live_abc123456");
    expect(redacted).not.toContain("my_secret_value");
    expect(redacted).toContain("[REDACTED_POSTGRES_URL]");
    expect(redacted).toContain("Bearer [REDACTED]");
  });
});
