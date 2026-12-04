import assert from "node:assert/strict";
import { Client } from "pg";

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  const usersRes = await client.query(
    "SELECT id, email, full_name FROM users ORDER BY id ASC",
  );
  assert.ok(usersRes.rows.length >= 2, "Expected seeded users");
  assert.equal(usersRes.rows[0]?.full_name, "Alice Example");

  const ordersRes = await client.query(
    "SELECT id, user_id, total_cents, status FROM orders ORDER BY id ASC",
  );
  assert.ok(ordersRes.rows.length >= 2, "Expected seeded orders");

  await client.query(
    "INSERT INTO users (email, full_name) VALUES ('charlie@example.com', 'Charlie Example')",
  );
} finally {
  await client.end();
}
