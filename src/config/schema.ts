import { z } from "zod";

export const DEFAULT_POSTGRES_IMAGE = "postgres:17-alpine";

export const RESERVED_DB_ENV_VARS = new Set<string>([
  "DATABASE_URL",
  "PGHOST",
  "PGPORT",
  "PGUSER",
  "PGPASSWORD",
  "PGDATABASE",
]);

const noNullBytesString = z
  .string()
  .refine((val) => !val.includes("\0"), { error: "String must not contain null bytes." });

const nonEmptySafeString = noNullBytesString.refine((val) => val.trim().length > 0, {
  error: "Value must not be empty.",
});

const envVarNameSchema = nonEmptySafeString.regex(/^[A-Za-z_][A-Za-z0-9_]*$/, {
  error: "Must be a valid environment variable name ([A-Za-z_][A-Za-z0-9_]*).",
});

export const DOCKER_IMAGE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,254}$/;
export const PG_VERSION_PATTERN = /^\d+(?:\.\d+)?(?:-[a-zA-Z0-9._-]+)?$/;

const commandSpecSchema = z
  .strictObject({
    command: nonEmptySafeString,
    args: z.array(noNullBytesString).default([]),
    cwd: nonEmptySafeString.optional(),
    timeoutMs: z.number().int().min(100).max(600_000).optional(),
    env: z.record(envVarNameSchema, noNullBytesString).optional(),
  })
  .superRefine((cmd, ctx) => {
    if (!cmd.env) {
      return;
    }
    for (const key of Object.keys(cmd.env)) {
      if (RESERVED_DB_ENV_VARS.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["env", key],
          message: `Cannot set reserved PostgreSQL environment variable '${key}' in command env; pg-rollout-check injects ephemeral connection settings automatically.`,
        });
      }
    }
  });

const phaseSpecSchema = z.strictObject({
  cwd: nonEmptySafeString.optional(),
  migrate: commandSpecSchema,
  test: commandSpecSchema.optional(),
});

const assertionSpecSchema = z
  .strictObject({
    name: nonEmptySafeString.regex(/^[a-zA-Z0-9._-]{1,128}$/, {
      error: "Assertion name must contain only [a-zA-Z0-9._-] (1-128 chars).",
    }),
    description: noNullBytesString.optional(),
    sql: nonEmptySafeString.optional(),
    file: nonEmptySafeString.optional(),
    expect: z.boolean().default(true),
    when: z.enum(["after-candidate", "both"]).default("after-candidate"),
  })
  .superRefine((assertion, ctx) => {
    const hasSql = assertion.sql !== undefined;
    const hasFile = assertion.file !== undefined;
    if (hasSql === hasFile) {
      ctx.addIssue({
        code: "custom",
        path: hasSql ? ["file"] : ["sql"],
        message: "Assertion must specify exactly one of 'sql' or 'file'.",
      });
    }
  });

const postgresSchema = z
  .strictObject({
    image: nonEmptySafeString
      .regex(DOCKER_IMAGE_PATTERN, {
        error: "Invalid Docker image reference.",
      })
      .optional(),
    version: nonEmptySafeString
      .regex(PG_VERSION_PATTERN, {
        error: "Invalid PostgreSQL version/tag (expected e.g. '17', '17-alpine', or '16.4').",
      })
      .optional(),
  })
  .superRefine((pgConfig, ctx) => {
    if (pgConfig.image !== undefined && pgConfig.version !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["version"],
        message: "Specify either 'postgres.image' or 'postgres.version', not both.",
      });
    }
  });

const timeoutsSchema = z.strictObject({
  containerStartMs: z.number().int().min(1000).max(600_000).default(60_000),
  migrateMs: z.number().int().min(100).max(600_000).default(30_000),
  testMs: z.number().int().min(100).max(600_000).default(60_000),
  assertionMs: z.number().int().min(100).max(600_000).default(10_000),
});

const envConfigSchema = z.strictObject({
  databaseUrlVar: envVarNameSchema.default("DATABASE_URL"),
  passThrough: z.array(envVarNameSchema).default([]),
});

const reportConfigSchema = z.strictObject({
  format: z.enum(["text", "json"]).default("text"),
  includeSubprocessOutput: z.boolean().default(false),
});

export const rolloutConfigSchema = z
  .strictObject({
    $schema: noNullBytesString.optional(),
    schemaVersion: z.literal("1"),
    postgres: postgresSchema.optional(),
    baseline: phaseSpecSchema,
    candidate: phaseSpecSchema,
    fixtures: z.array(nonEmptySafeString).default([]),
    assertions: z.array(assertionSpecSchema).default([]),
    timeouts: timeoutsSchema.optional(),
    env: envConfigSchema.optional(),
    report: reportConfigSchema.optional(),
  })
  .superRefine((cfg, ctx) => {
    const dbUrlVar = cfg.env?.databaseUrlVar ?? "DATABASE_URL";

    const checkCommandDbVar = (
      cmd: z.infer<typeof commandSpecSchema> | undefined,
      pathPrefix: (string | number)[],
    ): void => {
      if (!cmd?.env) {
        return;
      }
      if (Object.hasOwn(cmd.env, dbUrlVar)) {
        ctx.addIssue({
          code: "custom",
          path: [...pathPrefix, "env", dbUrlVar],
          message: `Cannot override configured databaseUrlVar '${dbUrlVar}' in command env.`,
        });
      }
    };

    checkCommandDbVar(cfg.baseline.migrate, ["baseline", "migrate"]);
    checkCommandDbVar(cfg.baseline.test, ["baseline", "test"]);
    checkCommandDbVar(cfg.candidate.migrate, ["candidate", "migrate"]);
    checkCommandDbVar(cfg.candidate.test, ["candidate", "test"]);

    if (cfg.env?.passThrough) {
      cfg.env.passThrough.forEach((varName, index) => {
        if (RESERVED_DB_ENV_VARS.has(varName) || varName === dbUrlVar) {
          ctx.addIssue({
            code: "custom",
            path: ["env", "passThrough", index],
            message: `Cannot pass through reserved database variable '${varName}'.`,
          });
        }
      });
    }

    const seenNames = new Set<string>();
    cfg.assertions.forEach((assertion, index) => {
      if (seenNames.has(assertion.name)) {
        ctx.addIssue({
          code: "custom",
          path: ["assertions", index, "name"],
          message: `Duplicate assertion name '${assertion.name}'. Assertion names must be unique.`,
        });
      }
      seenNames.add(assertion.name);
    });
  });

export type RawRolloutConfig = z.infer<typeof rolloutConfigSchema>;
export type RawCommandSpec = z.infer<typeof commandSpecSchema>;
export type RawAssertionSpec = z.infer<typeof assertionSpecSchema>;

export interface ResolvedCommandSpec {
  command: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  env: Record<string, string>;
}

export interface ResolvedAssertionSpec {
  name: string;
  description?: string;
  sql: string;
  sourceFile?: string;
  expect: boolean;
  when: "after-candidate" | "both";
}

export interface ResolvedRolloutConfig {
  configPath: string;
  configDir: string;
  schemaVersion: "1";
  postgresImage: string;
  baseline: {
    cwd: string;
    migrate: ResolvedCommandSpec;
    test?: ResolvedCommandSpec;
  };
  candidate: {
    cwd: string;
    migrate: ResolvedCommandSpec;
    test?: ResolvedCommandSpec;
  };
  fixtures: string[];
  assertions: ResolvedAssertionSpec[];
  timeouts: {
    containerStartMs: number;
    migrateMs: number;
    testMs: number;
    assertionMs: number;
  };
  env: {
    databaseUrlVar: string;
    passThrough: string[];
  };
  report: {
    format: "text" | "json";
    includeSubprocessOutput: boolean;
  };
}

export function resolvePostgresImage(
  postgres: RawRolloutConfig["postgres"],
  overrideImage?: string,
): string {
  if (overrideImage !== undefined) {
    if (!DOCKER_IMAGE_PATTERN.test(overrideImage)) {
      throw new Error(`Invalid PostgreSQL image reference: '${overrideImage}'.`);
    }
    return overrideImage;
  }
  if (postgres?.image) {
    return postgres.image;
  }
  if (postgres?.version) {
    const tag = postgres.version.includes("-")
      ? postgres.version
      : `${postgres.version}-alpine`;
    return `postgres:${tag}`;
  }
  return DEFAULT_POSTGRES_IMAGE;
}
