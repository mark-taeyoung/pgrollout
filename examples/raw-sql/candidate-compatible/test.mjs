import assert from "node:assert/strict";
import { Client } from "pg";

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  const res = await client.query(
    "SELECT id, email, COALESCE(display_name, full_name) AS name FROM users ORDER BY id ASC",
  );
  assert.equal(res.rows[0]?.name, "Alice Example");

  await client.query(
    "INSERT INTO users (email, full_name, display_name) VALUES ('dana@example.com', 'Dana Example', 'Dana')",
  );
} finally {
  await client.end();
}
