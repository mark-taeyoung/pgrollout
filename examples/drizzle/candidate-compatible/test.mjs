import assert from "node:assert/strict";
import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { users } from "./schema.mjs";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

try {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      fullName: users.fullName,
      displayName: users.displayName,
    })
    .from(users)
    .orderBy(asc(users.id));

  assert.ok(rows.length >= 2, "Expected seeded users");
  assert.equal(rows[0]?.displayName, "Alice Example");

  const inserted = await db
    .insert(users)
    .values({
      email: "drizzle-candidate@example.com",
      fullName: "Drizzle Candidate",
      displayName: "Drizzle Candidate",
    })
    .returning();
  assert.equal(inserted[0]?.displayName, "Drizzle Candidate");
} finally {
  await pool.end();
}
