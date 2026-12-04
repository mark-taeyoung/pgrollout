import { Client } from "pg";

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  const applied = await client.query(
    "SELECT 1 FROM schema_migrations WHERE version = '002_add_display_name'",
  );
  if (applied.rowCount === 0) {
    await client.query(`
      ALTER TABLE users ADD COLUMN display_name TEXT;
      UPDATE users SET display_name = full_name WHERE display_name IS NULL;
      INSERT INTO schema_migrations (version) VALUES ('002_add_display_name');
    `);
  }
} finally {
  await client.end();
}
