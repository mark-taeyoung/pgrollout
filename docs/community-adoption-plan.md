# Community Adoption & Sustainability Plan

## Goal

Build `pg-rollout-check` into a reliable, low-maintenance open-source infrastructure tool that backend and platform engineers adopt voluntarily in real CI/CD pipelines—without synthetic metrics, cloud lock-in, or hype.

## 1. Core Value Proposition

Static linters (`Squawk`, `pgfence`, `Eugene`) catch dangerous DDL lock patterns before deployment, while `pg-rollout-check` fills the complementary behavioral gap: verifying against real PostgreSQL and synthetic fixture rows that a candidate migration neither corrupts data nor breaks the *currently running* previous application release during a rolling deployment.

## 2. Adoption Strategy (Organic, Technical-First)

1. **Zero-Friction First 5 Minutes**:
   - Single dev dependency (`npm install --save-dev pg-rollout-check`)
   - `npx pg-rollout-check init` presets for Raw SQL, Prisma, and Drizzle
   - Runnable copy-pasteable `examples/` for immediate reproduction of real `42703` (`undefined_column`) and constraint failures
2. **Ecosystem Integration Guides**:
   - Document clear pairing with Prisma 7 (`prisma migrate deploy`), Drizzle Kit (`drizzle-kit migrate`), and static linters (`Squawk` + `pg-rollout-check` together in GitHub Actions).
   - Provide copy-pasteable CI workflows (`examples/github-actions/rollout-check.yml`) with honest security guidance around `pull_request` vs `pull_request_target`.
3. **Real Regression Case Studies**:
   - Publish reproducible migration incident examples (column rename breaking rolling deploy, `NOT NULL` on backfilled NULLs, type cast failure on dirty fixtures, expand-and-contract verification).
4. **Transparent Governance & Scope Discipline**:
   - Maintain a small, focused runtime dependency tree (`@testcontainers/postgresql`, `pg`, `zod`, `commander`) so a solo maintainer can triage CVEs and upgrades sustainably.
   - Defer non-essential P2 features until real user issues demonstrate demand.
   - Document all limitations honestly in `README.md` and `docs/security-model.md`.

## 3. Sustainable Solo-Maintainer Operations

- Automated weekly dependency updates via `.github/dependabot.yml`
- Automated CI matrix across Node 22/24 and real PostgreSQL integration suites
- Automated OIDC Trusted Publishing with provenance via `.github/workflows/release.yml`
- Structured issue templates separating reproducible bug reports from feature proposals
