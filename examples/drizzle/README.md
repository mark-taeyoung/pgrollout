# Drizzle ORM Example

Demonstrates `pg-rollout-check` with Drizzle Kit (`drizzle-kit migrate`) and Drizzle ORM (`drizzle-orm/node-postgres`).

## Setup

```bash
cd examples/drizzle
npm install
```

## Run Compatible Expand Migration (Exits `0`)

```bash
npx pg-rollout-check run --config rollout-check.json
```

## Run Breaking Column Rename Migration (Exits `1`)

```bash
npx pg-rollout-check run --config rollout-check.breaking.json
```

`candidate-breaking` renames `full_name` to `display_name`. Candidate tests pass, while baseline `drizzle-orm` queries fail against PostgreSQL with `undefined_column` (`SQLSTATE: 42703`).
