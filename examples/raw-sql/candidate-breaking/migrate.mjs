import { Client } from "pg";

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  const applied = await client.query(
    "SELECT 1 FROM schema_migrations WHERE version = '002_rename_full_name'",
  );
  if (applied.rowCount === 0) {
    await client.query(`
      ALTER TABLE users RENAME COLUMN full_name TO display_name;
      INSERT INTO schema_migrations (version) VALUES ('002_rename_full_name');
    `);
  }
} finally {
  await client.end();
}
