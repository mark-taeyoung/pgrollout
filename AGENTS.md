# AGENTS.md

Engineering guide for human contributors and AI coding assistants working on `pg-rollout-check`.

## Project Overview

`pg-rollout-check` is a local-first, Apache-2.0 TypeScript CLI and library that verifies PostgreSQL database migrations against real ephemeral PostgreSQL containers across three isolated scenarios (Baseline, Backward Compatibility, Candidate Compatibility).

## Repository Layout

- `src/config/`: Zod v4 schema (`schema.ts`) and secure path-contained loader (`loader.ts`)
- `src/postgres/`: Container lifecycle (`container.ts`), isolated DB creation/teardown (`database.ts`), log observer (`log-observer.ts`), official SQLSTATE catalog (`sqlstate.ts`)
- `src/engine/`: Shell-less subprocess runner (`process.ts`), SQL fixture loader (`fixtures.ts`), read-only SQL assertion evaluator (`assertions.ts`), 3-scenario orchestrator (`runner.ts`)
- `src/security/`: Secret redactor (`redactor.ts`)
- `src/report/`: Versioned report schema (`types.ts`), terminal formatter (`text.ts`), JSON formatter (`json.ts`)
- `src/cli/`: CLI parser (`index.ts`), entrypoint (`bin.ts`), `init` template generator (`init.ts`)
- `schemas/`: JSON Schema for `rollout-check.json`
- `docs/`: ADRs (`docs/adr/`), security model (`docs/security-model.md`), competitive research (`docs/research/`), troubleshooting & release checklists
- `examples/`: Standalone runnable examples (`raw-sql`, `prisma`, `drizzle`, `github-actions`)
- `tests/`: Unit tests (`tests/unit/`) and real PostgreSQL integration/E2E tests (`tests/integration/`)

## Quality Gates

Run before committing or proposing PRs:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration   # requires running Docker daemon
pnpm build
```

## Non-Negotiable Engineering Rules

1. **TypeScript strict mode**: `strict: true`, `noUncheckedIndexedAccess: true`, zero `any` (enforced by ESLint).
2. **Real PostgreSQL in integration tests**: Never mock PostgreSQL or `pg` inside `tests/integration/`. Tests must verify real PostgreSQL behavior and real failure SQLSTATEs.
3. **Zero cloud / zero LLM / zero telemetry**: Core verification must operate completely locally with deterministic execution and no outbound API calls (aside from Docker image pulls if not cached).
4. **No secret leaks**: Route subprocess output and errors through `SecretRedactor`. Never inject arbitrary host `process.env` into child processes or allow user configs to redirect DB variables away from ephemeral databases.
5. **Shell-less subprocess execution**: Always use `spawn(command, args, { shell: false })`.
6. **Factual reporting only**: Never fabricate SQLSTATE codes or claim safety guarantees beyond the checks actually executed.
7. **Minimal dependencies**: Do not add ORMs (Prisma, Drizzle) to root `package.json`. Keep ORM integrations isolated inside `examples/`.
8. **Single package**: Keep a flat single-package layout unless an explicit architectural need proves otherwise.
