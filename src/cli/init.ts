import fs from "node:fs";
import path from "node:path";

export type InitTemplate = "raw-sql" | "prisma" | "drizzle";

export interface InitOptions {
  configPath?: string;
  template?: InitTemplate;
  force?: boolean;
}

export interface InitResult {
  configPath: string;
  template: InitTemplate;
}

export function buildTemplateConfig(template: InitTemplate): Record<string, unknown> {
  switch (template) {
    case "prisma":
      return {
        $schema:
          "https://raw.githubusercontent.com/mark-taeyoung/pgrollout/main/schemas/rollout-check.schema.json",
        schemaVersion: "1",
        postgres: {
          version: "17-alpine",
        },
        baseline: {
          cwd: "./baseline",
          migrate: {
            command: "npx",
            args: ["prisma", "migrate", "deploy"],
          },
          test: {
            command: "npm",
            args: ["test"],
          },
        },
        candidate: {
          cwd: "./candidate",
          migrate: {
            command: "npx",
            args: ["prisma", "migrate", "deploy"],
          },
          test: {
            command: "npm",
            args: ["test"],
          },
        },
        fixtures: ["./fixtures/seed.sql"],
        assertions: [
          {
            name: "users-preserved",
            description: "Ensure existing seeded user records remain present after candidate migration.",
            sql: "SELECT COUNT(*) >= 1 FROM users;",
            expect: true,
            when: "both",
          },
        ],
      };

    case "drizzle":
      return {
        $schema:
          "https://raw.githubusercontent.com/mark-taeyoung/pgrollout/main/schemas/rollout-check.schema.json",
        schemaVersion: "1",
        postgres: {
          version: "17-alpine",
        },
        baseline: {
          cwd: "./baseline",
          migrate: {
            command: "npx",
            args: ["drizzle-kit", "migrate"],
          },
          test: {
            command: "npm",
            args: ["test"],
          },
        },
        candidate: {
          cwd: "./candidate",
          migrate: {
            command: "npx",
            args: ["drizzle-kit", "migrate"],
          },
          test: {
            command: "npm",
            args: ["test"],
          },
        },
        fixtures: ["./fixtures/seed.sql"],
        assertions: [
          {
            name: "users-preserved",
            description: "Ensure existing seeded user records remain present after candidate migration.",
            sql: "SELECT COUNT(*) >= 1 FROM users;",
            expect: true,
            when: "both",
          },
        ],
      };

    case "raw-sql":
      return {
        $schema:
          "https://raw.githubusercontent.com/mark-taeyoung/pgrollout/main/schemas/rollout-check.schema.json",
        schemaVersion: "1",
        postgres: {
          version: "17-alpine",
        },
        baseline: {
          cwd: "./baseline",
          migrate: {
            command: "node",
            args: ["migrate.mjs"],
          },
          test: {
            command: "node",
            args: ["test.mjs"],
          },
        },
        candidate: {
          cwd: "./candidate",
          migrate: {
            command: "node",
            args: ["migrate.mjs"],
          },
          test: {
            command: "node",
            args: ["test.mjs"],
          },
        },
        fixtures: ["./fixtures/seed.sql"],
        assertions: [
          {
            name: "users-preserved",
            description: "Ensure existing seeded user records remain present after candidate migration.",
            sql: "SELECT COUNT(*) >= 1 FROM users;",
            expect: true,
            when: "both",
          },
        ],
      };
  }
}

export function initConfigFile(options: InitOptions = {}): InitResult {
  const targetPath = path.resolve(process.cwd(), options.configPath ?? "rollout-check.json");
  const template: InitTemplate = options.template ?? "raw-sql";
  const force = options.force ?? false;

  if (fs.existsSync(targetPath) && !force) {
    throw new Error(
      `Configuration file already exists at '${targetPath}'. Pass --force to overwrite.`,
    );
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const content = `${JSON.stringify(buildTemplateConfig(template), null, 2)}\n`;
  fs.writeFileSync(targetPath, content, "utf8");

  return {
    configPath: targetPath,
    template,
  };
}
