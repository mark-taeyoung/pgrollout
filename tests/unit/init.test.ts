import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initConfigFile } from "../../src/cli/init.js";
import { rolloutConfigSchema } from "../../src/config/schema.js";

describe("initConfigFile", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pgrc-init-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(["raw-sql", "prisma", "drizzle"] as const)(
    "generates a schema-valid configuration for template '%s'",
    (template) => {
      const target = path.join(tempDir, `${template}.json`);
      const result = initConfigFile({ configPath: target, template });
      expect(result.template).toBe(template);

      const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;
      const validation = rolloutConfigSchema.safeParse(parsed);
      expect(validation.success).toBe(true);
    },
  );

  it("refuses to overwrite an existing file without --force", () => {
    const target = path.join(tempDir, "rollout-check.json");
    initConfigFile({ configPath: target, template: "raw-sql" });

    expect(() =>
      initConfigFile({ configPath: target, template: "prisma", force: false }),
    ).toThrow(/already exists/);

    initConfigFile({ configPath: target, template: "prisma", force: true });
    const updated = JSON.parse(fs.readFileSync(target, "utf8")) as {
      baseline: { migrate: { args: string[] } };
    };
    expect(updated.baseline.migrate.args).toContain("prisma");
  });
});
