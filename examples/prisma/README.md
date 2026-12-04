# Prisma Example (Prisma 7 + `@prisma/adapter-pg`)

Demonstrates `pg-rollout-check` with real Prisma ORM 7 migrations (`prisma migrate deploy`) and `PrismaClient` tests.

## Setup

```bash
cd examples/prisma
npm install
npm run generate
```

## Run Compatible Expand Migration (Exits `0`)

```bash
npx pg-rollout-check run --config rollout-check.json
```

`candidate-compatible` adds `display_name` while keeping `full_name` populated, allowing both baseline and candidate `PrismaClient` queries to succeed.

## Run Breaking Column Rename Migration (Exits `1`)

```bash
npx pg-rollout-check run --config rollout-check.breaking.json
```

`candidate-breaking` renames `full_name` to `display_name` immediately. Candidate tests pass, while baseline `PrismaClient` queries fail against PostgreSQL with `undefined_column` (`SQLSTATE: 42703`).
