import fs from "node:fs";
import path from "node:path";
import { ZodError } from "zod";
import {
  type RawCommandSpec,
  type ResolvedAssertionSpec,
  type ResolvedCommandSpec,
  type ResolvedRolloutConfig,
  resolvePostgresImage,
  rolloutConfigSchema,
} from "./schema.js";

export class ConfigError extends Error {
  public readonly issues: string[];

  public constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export interface LoadConfigOptions {
  allowExternalPaths?: boolean;
  postgresImageOverride?: string;
}

function isWithinDirectory(candidatePath: string, rootDir: string): boolean {
  const relative = path.relative(rootDir, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function resolveAndValidatePath(
  rawPath: string,
  configDir: string,
  canonicalConfigDir: string,
  fieldLabel: string,
  expectedKind: "directory" | "file",
  allowExternalPaths: boolean,
): string {
  const resolved = path.resolve(configDir, rawPath);

  if (!fs.existsSync(resolved)) {
    throw new ConfigError(
      `Invalid path for '${fieldLabel}': '${rawPath}' does not exist (resolved to '${resolved}').`,
    );
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = fs.realpathSync(resolved);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Unable to resolve path for '${fieldLabel}': ${detail}`);
  }

  if (!allowExternalPaths && !isWithinDirectory(canonicalTarget, canonicalConfigDir)) {
    throw new ConfigError(
      `Path containment violation for '${fieldLabel}': '${rawPath}' resolves to '${canonicalTarget}', which is outside config directory '${canonicalConfigDir}'. Pass --allow-external-paths to permit external paths.`,
    );
  }

  const stat = fs.statSync(canonicalTarget);
  if (expectedKind === "directory" && !stat.isDirectory()) {
    throw new ConfigError(`Invalid '${fieldLabel}': expected a directory at '${canonicalTarget}'.`);
  }
  if (expectedKind === "file" && !stat.isFile()) {
    throw new ConfigError(`Invalid '${fieldLabel}': expected a regular file at '${canonicalTarget}'.`);
  }

  return canonicalTarget;
}

function formatZodError(err: ZodError): string[] {
  return err.issues.map((issue) => {
    const pathText = issue.path.length > 0 ? issue.path.join(".") : "<root>";
    return `${pathText}: ${issue.message}`;
  });
}

function resolveCommandSpec(
  raw: RawCommandSpec,
  phaseCwd: string,
  defaultTimeoutMs: number,
  configDir: string,
  canonicalConfigDir: string,
  fieldPrefix: string,
  allowExternalPaths: boolean,
): ResolvedCommandSpec {
  const cmdCwd =
    raw.cwd !== undefined
      ? resolveAndValidatePath(
          raw.cwd,
          configDir,
          canonicalConfigDir,
          `${fieldPrefix}.cwd`,
          "directory",
          allowExternalPaths,
        )
      : phaseCwd;

  return {
    command: raw.command,
    args: [...raw.args],
    cwd: cmdCwd,
    timeoutMs: raw.timeoutMs ?? defaultTimeoutMs,
    env: raw.env ? { ...raw.env } : {},
  };
}

export function loadConfig(
  configPathInput = "rollout-check.json",
  options: LoadConfigOptions = {},
): ResolvedRolloutConfig {
  const allowExternalPaths = options.allowExternalPaths ?? false;
  const resolvedConfigPath = path.resolve(process.cwd(), configPathInput);

  if (!fs.existsSync(resolvedConfigPath)) {
    throw new ConfigError(
      `Configuration file not found: '${resolvedConfigPath}'. Run 'pg-rollout-check init' to generate a starter rollout-check.json.`,
    );
  }

  const configStat = fs.statSync(resolvedConfigPath);
  if (!configStat.isFile()) {
    throw new ConfigError(`Configuration path is not a regular file: '${resolvedConfigPath}'.`);
  }

  const canonicalConfigPath = fs.realpathSync(resolvedConfigPath);
  const configDir = path.dirname(resolvedConfigPath);
  const canonicalConfigDir = path.dirname(canonicalConfigPath);

  let parsedJson: unknown;
  try {
    const rawContent = fs.readFileSync(canonicalConfigPath, "utf8");
    parsedJson = JSON.parse(rawContent) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Failed to parse JSON in '${canonicalConfigPath}': ${detail}`);
  }

  const validation = rolloutConfigSchema.safeParse(parsedJson);
  if (!validation.success) {
    const issues = formatZodError(validation.error);
    throw new ConfigError(
      `Configuration validation failed for '${canonicalConfigPath}':\n${issues.map((i) => `  - ${i}`).join("\n")}`,
      issues,
    );
  }

  const raw = validation.data;

  let postgresImage: string;
  try {
    postgresImage = resolvePostgresImage(raw.postgres, options.postgresImageOverride);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(detail);
  }

  const timeouts = {
    containerStartMs: raw.timeouts?.containerStartMs ?? 60_000,
    migrateMs: raw.timeouts?.migrateMs ?? 30_000,
    testMs: raw.timeouts?.testMs ?? 60_000,
    assertionMs: raw.timeouts?.assertionMs ?? 10_000,
  };

  const baselineCwd =
    raw.baseline.cwd !== undefined
      ? resolveAndValidatePath(
          raw.baseline.cwd,
          configDir,
          canonicalConfigDir,
          "baseline.cwd",
          "directory",
          allowExternalPaths,
        )
      : canonicalConfigDir;

  const candidateCwd =
    raw.candidate.cwd !== undefined
      ? resolveAndValidatePath(
          raw.candidate.cwd,
          configDir,
          canonicalConfigDir,
          "candidate.cwd",
          "directory",
          allowExternalPaths,
        )
      : canonicalConfigDir;

  const baselineMigrate = resolveCommandSpec(
    raw.baseline.migrate,
    baselineCwd,
    timeouts.migrateMs,
    configDir,
    canonicalConfigDir,
    "baseline.migrate",
    allowExternalPaths,
  );

  const baselineTest = raw.baseline.test
    ? resolveCommandSpec(
        raw.baseline.test,
        baselineCwd,
        timeouts.testMs,
        configDir,
        canonicalConfigDir,
        "baseline.test",
        allowExternalPaths,
      )
    : undefined;

  const candidateMigrate = resolveCommandSpec(
    raw.candidate.migrate,
    candidateCwd,
    timeouts.migrateMs,
    configDir,
    canonicalConfigDir,
    "candidate.migrate",
    allowExternalPaths,
  );

  const candidateTest = raw.candidate.test
    ? resolveCommandSpec(
        raw.candidate.test,
        candidateCwd,
        timeouts.testMs,
        configDir,
        canonicalConfigDir,
        "candidate.test",
        allowExternalPaths,
      )
    : undefined;

  const fixtures = raw.fixtures.map((fixturePath, idx) =>
    resolveAndValidatePath(
      fixturePath,
      configDir,
      canonicalConfigDir,
      `fixtures[${idx}]`,
      "file",
      allowExternalPaths,
    ),
  );

  const assertions: ResolvedAssertionSpec[] = raw.assertions.map((assertion, idx) => {
    if (assertion.file !== undefined) {
      const resolvedFile = resolveAndValidatePath(
        assertion.file,
        configDir,
        canonicalConfigDir,
        `assertions[${idx}].file`,
        "file",
        allowExternalPaths,
      );
      const sqlContent = fs.readFileSync(resolvedFile, "utf8");
      if (sqlContent.trim().length === 0) {
        throw new ConfigError(
          `Invalid assertion '${assertion.name}': SQL file '${resolvedFile}' is empty.`,
        );
      }
      return {
        name: assertion.name,
        ...(assertion.description !== undefined ? { description: assertion.description } : {}),
        sql: sqlContent,
        sourceFile: resolvedFile,
        expect: assertion.expect,
        when: assertion.when,
      };
    }

    return {
      name: assertion.name,
      ...(assertion.description !== undefined ? { description: assertion.description } : {}),
      sql: assertion.sql ?? "",
      expect: assertion.expect,
      when: assertion.when,
    };
  });

  return {
    configPath: canonicalConfigPath,
    configDir: canonicalConfigDir,
    schemaVersion: raw.schemaVersion,
    postgresImage,
    baseline: {
      cwd: baselineCwd,
      migrate: baselineMigrate,
      ...(baselineTest !== undefined ? { test: baselineTest } : {}),
    },
    candidate: {
      cwd: candidateCwd,
      migrate: candidateMigrate,
      ...(candidateTest !== undefined ? { test: candidateTest } : {}),
    },
    fixtures,
    assertions,
    timeouts,
    env: {
      databaseUrlVar: raw.env?.databaseUrlVar ?? "DATABASE_URL",
      passThrough: [...(raw.env?.passThrough ?? [])],
    },
    report: {
      format: raw.report?.format ?? "text",
      includeSubprocessOutput: raw.report?.includeSubprocessOutput ?? false,
    },
  };
}
