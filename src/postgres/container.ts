import crypto from "node:crypto";
import type { Readable } from "node:stream";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Client } from "pg";
import { SecretRedactor } from "../security/redactor.js";
import { PostgresLogObserver } from "./log-observer.js";

export interface DatabaseConnectionInfo {
  dbName: string;
  host: string;
  port: number;
  user: string;
  password: string;
  connectionUri: string;
}

export interface PostgresContainerHandle {
  readonly image: string;
  readonly serverVersion: string;
  readonly containerId: string;
  readonly logObserver: PostgresLogObserver;
  createAdminClient(): Client;
  buildConnectionInfo(dbName: string): DatabaseConnectionInfo;
  stop(): Promise<void>;
}

export interface StartPostgresOptions {
  image: string;
  startupTimeoutMs: number;
  redactor: SecretRedactor;
  runId?: string;
  abortSignal?: AbortSignal;
}

export class InfrastructureError extends Error {
  public constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "InfrastructureError";
  }
}

export async function startPostgresContainer(
  options: StartPostgresOptions,
): Promise<PostgresContainerHandle> {
  if (options.abortSignal?.aborted) {
    throw new InfrastructureError("Aborted before starting PostgreSQL container.");
  }

  const user = `pgrc_${crypto.randomBytes(6).toString("hex")}`;
  const password = crypto.randomBytes(24).toString("base64url");
  const adminDatabase = "pgrc_admin";

  options.redactor.registerSecret(password);

  const logObserver = new PostgresLogObserver(options.redactor);
  let logStream: Readable | undefined;
  let startedContainer: StartedPostgreSqlContainer | undefined;

  const containerBuilder = new PostgreSqlContainer(options.image)
    .withDatabase(adminDatabase)
    .withUsername(user)
    .withPassword(password)
    .withStartupTimeout(options.startupTimeoutMs)
    .withCommand([
      "postgres",
      "-c",
      "log_line_prefix=[pgrollout:%d:%e] ",
      "-c",
      "log_min_error_statement=error",
    ])
    .withLogConsumer((stream) => {
      logStream = stream;
      stream.on("data", (chunk: Buffer | string) => {
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        logObserver.ingestChunk(text);
      });
      stream.on("error", () => {
        // Ignore stream errors during container shutdown.
      });
    });

  if (options.runId) {
    containerBuilder.withLabels({ "pg-rollout-check.run-id": options.runId });
  }

  try {
    startedContainer = await containerBuilder.start();

    if (options.abortSignal?.aborted) {
      await safeStopContainer(startedContainer, logStream);
      throw new InfrastructureError("Run aborted while starting PostgreSQL container.");
    }

    const host = startedContainer.getHost();
    const port = startedContainer.getPort();
    const buildConnectionInfo = (dbName: string): DatabaseConnectionInfo => {
      const encodedUser = encodeURIComponent(user);
      const encodedPassword = encodeURIComponent(password);
      const encodedDb = encodeURIComponent(dbName);
      const connectionUri = `postgresql://${encodedUser}:${encodedPassword}@${host}:${port}/${encodedDb}`;
      options.redactor.registerConnectionUri(connectionUri);
      return {
        dbName,
        host,
        port,
        user,
        password,
        connectionUri,
      };
    };

    const adminInfo = buildConnectionInfo(adminDatabase);
    const createAdminClient = (): Client =>
      new Client({
        connectionString: adminInfo.connectionUri,
      });

    let serverVersion = "unknown";
    const client = createAdminClient();
    try {
      await client.connect();
      const versionResult = await client.query<{ server_version: string }>("SHOW server_version");
      serverVersion = versionResult.rows[0]?.server_version ?? "unknown";
    } finally {
      await client.end().catch(() => undefined);
    }

    let stopped = false;
    const containerRef = startedContainer;

    return {
      image: options.image,
      serverVersion,
      containerId: containerRef.getId(),
      logObserver,
      createAdminClient,
      buildConnectionInfo,
      async stop(): Promise<void> {
        if (stopped) {
          return;
        }
        stopped = true;
        await safeStopContainer(containerRef, logStream);
      },
    };
  } catch (err) {
    if (startedContainer) {
      await safeStopContainer(startedContainer, logStream);
    } else if (logStream) {
      logStream.destroy();
    }
    if (err instanceof InfrastructureError) {
      throw err;
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new InfrastructureError(
      `Failed to start ephemeral PostgreSQL container (${options.image}): ${options.redactor.redact(rawMsg)}`,
      err,
    );
  }
}

async function safeStopContainer(
  container: StartedPostgreSqlContainer,
  logStream: Readable | undefined,
): Promise<void> {
  if (logStream && !logStream.destroyed) {
    logStream.destroy();
  }
  await container.stop({ remove: true, removeVolumes: true }).catch(() => undefined);
}
