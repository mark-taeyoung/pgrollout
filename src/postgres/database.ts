import crypto from "node:crypto";
import type { Client } from "pg";
import type { DatabaseConnectionInfo } from "./container.js";

const DB_NAME_REGEX = /^[a-z][a-z0-9_]{1,62}$/;
const PREFIX_REGEX = /^[a-z0-9_]{1,16}$/;

export function assertValidDbName(dbName: string): void {
  if (!DB_NAME_REGEX.test(dbName)) {
    throw new Error(`Invalid PostgreSQL database identifier: '${dbName}'.`);
  }
}

export async function createIsolatedDatabase(
  adminClient: Client,
  prefix: string,
  buildConnectionInfo: (dbName: string) => DatabaseConnectionInfo,
): Promise<DatabaseConnectionInfo> {
  if (!PREFIX_REGEX.test(prefix)) {
    throw new Error(`Invalid database prefix: '${prefix}'.`);
  }

  const dbName = `pgrc_${prefix}_${crypto.randomBytes(4).toString("hex")}`;
  assertValidDbName(dbName);

  await adminClient.query(`CREATE DATABASE "${dbName}"`);
  return buildConnectionInfo(dbName);
}

export async function dropIsolatedDatabase(adminClient: Client, dbName: string): Promise<void> {
  assertValidDbName(dbName);

  await adminClient.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
    [dbName],
  );
  await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}"`);
}
