# Raw SQL Example

Demonstrates `pg-rollout-check` with plain SQL migrations using `pg` (zero ORM dependency).

## Setup

```bash
cd examples/raw-sql
npm install
```

## Run Compatible Expand Migration (Exits `0`)

```bash
npx pg-rollout-check run --config rollout-check.json
```

`candidate-compatible` adds `display_name` while keeping `full_name`, so both the previous and candidate application tests pass.

## Run Breaking Column Rename Migration (Exits `1`)

```bash
npx pg-rollout-check run --config rollout-check.breaking.json
```

`candidate-breaking` renames `full_name` to `display_name` in one step. The candidate app passes, while the previous app fails with `PostgreSQL error: undefined_column` (`SQLSTATE: 42703`).
