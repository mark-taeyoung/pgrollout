import { spawn } from "node:child_process";
import type { ResolvedCommandSpec } from "../config/schema.js";
import type { DatabaseConnectionInfo } from "../postgres/container.js";
import type { SecretRedactor } from "../security/redactor.js";

const MAX_OUTPUT_BYTES = 256 * 1024;
const KILL_GRACE_MS = 2000;

const SAFE_BASE_ENV_KEYS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "TERM",
  "TZ",
  "NODE_ENV",
  "SystemRoot",
  "ComSpec",
] as const;

export interface ProcessExecutionOptions {
  spec: ResolvedCommandSpec;
  connection: DatabaseConnectionInfo;
  databaseUrlVar: string;
  passThroughEnv: readonly string[];
  scenarioName: string;
  redactor: SecretRedactor;
  abortSignal?: AbortSignal;
}

export interface ProcessExecutionResult {
  success: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  spawnError?: string;
}

export function buildSubprocessEnv(
  hostEnv: NodeJS.ProcessEnv,
  specEnv: Readonly<Record<string, string>>,
  passThroughEnv: readonly string[],
  connection: DatabaseConnectionInfo,
  databaseUrlVar: string,
  scenarioName: string,
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const key of SAFE_BASE_ENV_KEYS) {
    const val = hostEnv[key];
    if (val !== undefined) {
      result[key] = val;
    }
  }

  for (const key of passThroughEnv) {
    const val = hostEnv[key];
    if (val !== undefined) {
      result[key] = val;
    }
  }

  for (const [key, val] of Object.entries(specEnv)) {
    result[key] = val;
  }

  result.CI = "true";
  result.PGROLLOUT_SCENARIO = scenarioName;

  // Ephemeral PostgreSQL credentials always win last.
  result.DATABASE_URL = connection.connectionUri;
  result[databaseUrlVar] = connection.connectionUri;
  result.PGHOST = connection.host;
  result.PGPORT = String(connection.port);
  result.PGUSER = connection.user;
  result.PGPASSWORD = connection.password;
  result.PGDATABASE = connection.dbName;

  return result;
}

function appendBounded(
  chunks: Buffer[],
  currentBytes: number,
  nextChunk: Buffer,
): { bytes: number; truncated: boolean } {
  if (currentBytes >= MAX_OUTPUT_BYTES) {
    return { bytes: currentBytes, truncated: true };
  }
  const remaining = MAX_OUTPUT_BYTES - currentBytes;
  if (nextChunk.length <= remaining) {
    chunks.push(nextChunk);
    return { bytes: currentBytes + nextChunk.length, truncated: false };
  }
  chunks.push(nextChunk.subarray(0, remaining));
  return { bytes: MAX_OUTPUT_BYTES, truncated: true };
}

function terminateProcessTree(pid: number | undefined, sig: NodeJS.Signals): void {
  if (pid === undefined) {
    return;
  }
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, sig);
      return;
    } catch {
      // Fall back to direct pid kill if process group no longer exists.
    }
  }
  try {
    process.kill(pid, sig);
  } catch {
    // Process already exited.
  }
}

export async function runSubprocess(
  options: ProcessExecutionOptions,
): Promise<ProcessExecutionResult> {
  const startedAt = Date.now();

  if (options.abortSignal?.aborted) {
    return {
      success: false,
      exitCode: null,
      signal: null,
      timedOut: false,
      aborted: true,
      durationMs: 0,
      stdout: "",
      stderr: "",
      truncated: false,
    };
  }

  const env = buildSubprocessEnv(
    process.env,
    options.spec.env,
    options.passThroughEnv,
    options.connection,
    options.databaseUrlVar,
    options.scenarioName,
  );

  return new Promise<ProcessExecutionResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let truncated = false;

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;

    let timeoutTimer: NodeJS.Timeout | undefined;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const child = spawn(options.spec.command, options.spec.args, {
      cwd: options.spec.cwd,
      env,
      shell: false,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });

    const cleanupTimers = (): void => {
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
        timeoutTimer = undefined;
      }
      if (forceKillTimer !== undefined) {
        clearTimeout(forceKillTimer);
        forceKillTimer = undefined;
      }
      options.abortSignal?.removeEventListener("abort", onAbort);
    };

    const scheduleTermination = (): void => {
      terminateProcessTree(child.pid, "SIGTERM");
      if (forceKillTimer === undefined) {
        forceKillTimer = setTimeout(() => {
          terminateProcessTree(child.pid, "SIGKILL");
        }, KILL_GRACE_MS);
        forceKillTimer.unref();
      }
    };

    const onAbort = (): void => {
      if (settled) {
        return;
      }
      aborted = true;
      scheduleTermination();
    };

    if (options.abortSignal) {
      options.abortSignal.addEventListener("abort", onAbort, { once: true });
    }

    timeoutTimer = setTimeout(() => {
      if (settled) {
        return;
      }
      timedOut = true;
      scheduleTermination();
    }, options.spec.timeoutMs);
    timeoutTimer.unref();

    child.stdout.on("data", (chunk: Buffer) => {
      const next = appendBounded(stdoutChunks, stdoutBytes, chunk);
      stdoutBytes = next.bytes;
      truncated = truncated || next.truncated;
    });

    child.stderr.on("data", (chunk: Buffer) => {
      const next = appendBounded(stderrChunks, stderrBytes, chunk);
      stderrBytes = next.bytes;
      truncated = truncated || next.truncated;
    });

    const finalize = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
      spawnError?: string,
    ): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanupTimers();

      const stdout = options.redactor.redact(Buffer.concat(stdoutChunks).toString("utf8"));
      const stderr = options.redactor.redact(Buffer.concat(stderrChunks).toString("utf8"));
      const redactedSpawnError =
        spawnError !== undefined ? options.redactor.redact(spawnError) : undefined;

      resolve({
        success:
          !timedOut &&
          !aborted &&
          redactedSpawnError === undefined &&
          exitCode === 0,
        exitCode,
        signal,
        timedOut,
        aborted,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr,
        truncated,
        ...(redactedSpawnError !== undefined ? { spawnError: redactedSpawnError } : {}),
      });
    };

    child.on("error", (err: Error) => {
      finalize(null, null, err.message);
    });

    child.on("close", (code, signal) => {
      finalize(code, signal);
    });
  });
}
