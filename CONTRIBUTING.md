# Contributing to PG Rollout Check

Thank you for considering contributing to `pg-rollout-check`!

## Development Prerequisites

- Node.js `>=22.22.0`
- `pnpm` (v12 recommended, or Corepack)
- Running Docker daemon (required for `pnpm test:integration`)

## Local Setup

```bash
pnpm install
pnpm build
pnpm test
pnpm test:integration
```

## Quality Gates

Every pull request must pass all five local checks before review:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
```

## Engineering Guidelines

1. **Strict TypeScript**: Keep `strict: true`, `noUncheckedIndexedAccess: true`, and zero `any`.
2. **Real PostgreSQL in Integration Tests**: Never mock PostgreSQL or `pg` inside `tests/integration/`. Verify real PostgreSQL failure modes and real `SQLSTATE` codes.
3. **Local-First & Zero Telemetry**: Do not introduce outbound telemetry, cloud API dependencies, LLM calls, or mandatory logins.
4. **Minimal Core Dependencies**: Keep ORMs (Prisma, Drizzle, TypeORM, etc.) out of root `package.json`; add ORM demonstrations inside `examples/`.
5. **Security Invariants**:
   - Use `spawn(cmd, args, { shell: false })`.
   - Route subprocess output and error details through `SecretRedactor`.
   - Preserve allowlisted subprocess environment isolation and forced ephemeral DB variable precedence.
   - Maintain path containment by default in `src/config/loader.ts`.
6. **Factual Diagnostics Only**: Never guess `SQLSTATE` codes or claim safety guarantees beyond the checks executed.

## Pull Request Process

1. Open an issue or discuss substantial design changes before large refactors (see `docs/adr/` for architectural decisions).
2. Add unit tests (`tests/unit/`) and/or real PostgreSQL integration tests (`tests/integration/`) covering new behavior and failure modes.
3. Update `README.md`, `PROJECT_SPEC.md`, or `docs/` if behavior or configuration changes.
4. Ensure `CHANGELOG.md` notes user-facing changes when appropriate.
