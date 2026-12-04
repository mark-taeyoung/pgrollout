export { ConfigError, loadConfig, type LoadConfigOptions } from "./config/loader.js";
export {
  DEFAULT_POSTGRES_IMAGE,
  RESERVED_DB_ENV_VARS,
  resolvePostgresImage,
  rolloutConfigSchema,
  type RawAssertionSpec,
  type RawCommandSpec,
  type RawRolloutConfig,
  type ResolvedAssertionSpec,
  type ResolvedCommandSpec,
  type ResolvedRolloutConfig,
} from "./config/schema.js";
export {
  buildTemplateConfig,
  initConfigFile,
  type InitOptions,
  type InitResult,
  type InitTemplate,
} from "./cli/init.js";
export { runSqlAssertions, type AssertionBatchResult, type AssertionEvaluationResult } from "./engine/assertions.js";
export { loadSqlFixtures, type FixtureLoadResult } from "./engine/fixtures.js";
export {
  buildSubprocessEnv,
  runSubprocess,
  type ProcessExecutionOptions,
  type ProcessExecutionResult,
} from "./engine/process.js";
export { runRolloutCheck, type RunRolloutOptions } from "./engine/runner.js";
export {
  InfrastructureError,
  startPostgresContainer,
  type DatabaseConnectionInfo,
  type PostgresContainerHandle,
  type StartPostgresOptions,
} from "./postgres/container.js";
export { createIsolatedDatabase, dropIsolatedDatabase } from "./postgres/database.js";
export { PostgresLogObserver, type ObservedPostgresError } from "./postgres/log-observer.js";
export {
  extractPgErrorFromException,
  extractPgErrorFromOutput,
  isValidSqlStateCode,
  lookupSqlStateCondition,
  type PostgresErrorInfo,
} from "./postgres/sqlstate.js";
export { formatJsonReport } from "./report/json.js";
export { formatTextReport } from "./report/text.js";
export {
  createSkippedStage,
  type DiagnosticError,
  type ExitCode,
  type ReportSchemaVersion,
  type RolloutCheckReport,
  type RolloutResult,
  type StageKey,
  type StageReport,
  type StageStatus,
} from "./report/types.js";
export { SecretRedactor } from "./security/redactor.js";
export { getToolVersion } from "./version.js";
