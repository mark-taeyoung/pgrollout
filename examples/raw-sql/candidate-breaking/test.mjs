import assert from "node:assert/strict";
import { Client } from "pg";

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  const res = await client.query(
    "SELECT id, email, display_name FROM users ORDER BY id ASC",
  );
  assert.equal(res.rows[0]?.display_name, "Alice Example");
} finally {
  await client.end();
}
