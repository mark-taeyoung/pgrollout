import crypto from "node:crypto";
import { Command } from "commander";
import { ConfigError, loadConfig } from "../config/loader.js";
import { DEFAULT_POSTGRES_IMAGE } from "../config/schema.js";
import { runRolloutCheck } from "../engine/runner.js";
import { formatJsonReport } from "../report/json.js";
import { formatTextReport } from "../report/text.js";
import { createSkippedStage, type RolloutCheckReport } from "../report/types.js";
import { getToolVersion } from "../version.js";
import { initConfigFile, type InitTemplate } from "./init.js";

function isInitTemplate(value: string): value is InitTemplate {
  return value === "raw-sql" || value === "prisma" || value === "drizzle";
}

function buildConfigErrorReport(
  message: string,
  postgresImage: string,
): RolloutCheckReport {
  const now = new Date().toISOString();
  return {
    reportSchemaVersion: "1",
    toolVersion: getToolVersion(),
    runId: crypto.randomBytes(6).toString("hex"),
    startedAt: now,
    finishedAt: now,
    durationMs: 0,
    result: "CONFIG_ERROR",
    exitCode: 2,
    postgres: {
      image: postgresImage,
    },
    stages: {
      baselineMigration: createSkippedStage("Skipped due to configuration error"),
      baselineApplication: createSkippedStage("Skipped due to configuration error"),
      candidateMigration: createSkippedStage("Skipped due to configuration error"),
      dataIntegrity: createSkippedStage("Skipped due to configuration error"),
      previousAppCompatibility: createSkippedStage("Skipped due to configuration error"),
      candidateAppCompatibility: createSkippedStage("Skipped due to configuration error"),
    },
    assertions: [],
    errors: [
      {
        stage: "configuration",
        summary: message,
      },
    ],
    unverifiedAreas: ["All verification stages were skipped because configuration loading failed."],
  };
}

export function createCli(): Command {
  const program = new Command();

  program
    .name("pg-rollout-check")
    .description(
      "Test your PostgreSQL database migrations against real PostgreSQL before they break running applications.",
    )
    .version(getToolVersion());

  program
    .command("init")
    .description("Create a starter rollout-check.json configuration file.")
    .option("-c, --config <path>", "Path to configuration file", "rollout-check.json")
    .option("-t, --template <type>", "Template preset (raw-sql, prisma, drizzle)", "raw-sql")
    .option("-f, --force", "Overwrite existing configuration file", false)
    .action((opts: { config: string; template: string; force: boolean }) => {
      if (!isInitTemplate(opts.template)) {
        console.error(
          `Invalid template '${opts.template}'. Expected one of: raw-sql, prisma, drizzle.`,
        );
        process.exitCode = 2;
        return;
      }

      try {
        const result = initConfigFile({
          configPath: opts.config,
          template: opts.template,
          force: opts.force,
        });
        console.log(`Created ${result.configPath} (template: ${result.template}).`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Failed to initialize configuration: ${message}`);
        process.exitCode = 2;
      }
    });

  program
    .command("validate")
    .description("Validate rollout-check.json and referenced paths without starting PostgreSQL.")
    .option("-c, --config <path>", "Path to configuration file", "rollout-check.json")
    .option("--allow-external-paths", "Allow paths outside the configuration directory", false)
    .action((opts: { config: string; allowExternalPaths: boolean }) => {
      try {
        const resolved = loadConfig(opts.config, {
          allowExternalPaths: opts.allowExternalPaths,
        });
        console.log(
          `Configuration is valid (${resolved.configPath}, image: ${resolved.postgresImage}).`,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(message);
        process.exitCode = 2;
      }
    });

  program
    .command("run")
    .description("Run Baseline, Backward Compatibility, and Candidate Compatibility verification.")
    .option("-c, --config <path>", "Path to configuration file", "rollout-check.json")
    .option("--format <format>", "Output format (text, json)")
    .option("--verbose", "Include sanitized subprocess output on failure", false)
    .option("--allow-external-paths", "Allow paths outside the configuration directory", false)
    .option("--postgres-image <image>", "Override PostgreSQL Docker image")
    .action(
      async (opts: {
        config: string;
        format?: string;
        verbose: boolean;
        allowExternalPaths: boolean;
        postgresImage?: string;
      }) => {
        if (opts.format !== undefined && opts.format !== "text" && opts.format !== "json") {
          console.error(`Invalid output format '${opts.format}'. Expected 'text' or 'json'.`);
          process.exitCode = 2;
          return;
        }

        let resolvedConfig;
        try {
          resolvedConfig = loadConfig(opts.config, {
            allowExternalPaths: opts.allowExternalPaths,
            ...(opts.postgresImage !== undefined
              ? { postgresImageOverride: opts.postgresImage }
              : {}),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (opts.format === "json") {
            const report = buildConfigErrorReport(
              message,
              opts.postgresImage ?? DEFAULT_POSTGRES_IMAGE,
            );
            console.log(formatJsonReport(report));
          } else {
            console.error(message);
          }
          process.exitCode = err instanceof ConfigError ? 2 : 2;
          return;
        }

        const format = opts.format ?? resolvedConfig.report.format;
        const includeOutput = opts.verbose || resolvedConfig.report.includeSubprocessOutput;

        const abortController = new AbortController();
        const handleSignal = (sig: NodeJS.Signals): void => {
          console.error(`Received ${sig}; aborting and cleaning up PostgreSQL container...`);
          abortController.abort();
        };

        process.on("SIGINT", handleSignal);
        process.on("SIGTERM", handleSignal);

        try {
          const report = await runRolloutCheck(resolvedConfig, {
            abortSignal: abortController.signal,
            includeSubprocessOutput: includeOutput,
          });

          if (format === "json") {
            console.log(formatJsonReport(report));
          } else {
            console.log(formatTextReport(report, { verbose: includeOutput }));
          }

          process.exitCode = report.exitCode;
        } finally {
          process.off("SIGINT", handleSignal);
          process.off("SIGTERM", handleSignal);
        }
      },
    );

  return program;
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  const program = createCli();
  await program.parseAsync(argv);
}
