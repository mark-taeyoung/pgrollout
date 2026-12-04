# Release Checklist

Use this checklist before tagging or publishing a release candidate or stable release.

## 1. Local Quality & Packaging Gates

- [ ] Working tree is clean with intended changes only (`git status`)
- [ ] `pnpm install --frozen-lockfile` succeeds
- [ ] `pnpm lint` passes with zero errors or warnings
- [ ] `pnpm typecheck` passes with zero errors
- [ ] `pnpm test` passes all unit tests
- [ ] `pnpm test:integration` passes against real PostgreSQL (including PG 16, 17, 18 and Raw SQL / Prisma / Drizzle examples)
- [ ] `pnpm build` succeeds cleanly
- [ ] `pnpm audit` reviewed and any actionable advisories resolved or documented
- [ ] `pnpm pack` inspected (`tar -tzf pg-rollout-check-*.tgz`) to verify only `dist/`, `schemas/`, `README.md`, `LICENSE`, `CHANGELOG.md`, and `package.json` are included (no tests, examples, `.env`, or dev artifacts)
- [ ] Clean tarball install smoke test in `/tmp` succeeds (`npm install <tarball>`, `npx pg-rollout-check --version`, `init`, `run`)

## 2. Documentation & Metadata

- [ ] `package.json` version updated following SemVer
- [ ] `CHANGELOG.md` updated with release date, notes, and breaking changes (if any)
- [ ] `README.md` supported Node.js and PostgreSQL versions match actually tested versions
- [ ] `docs/security-model.md` and `SECURITY.md` reflect current behavior accurately

## 3. Repository & Supply-Chain Hardening (One-Time / Periodic)

- [ ] First-time bootstrap for brand-new packages: ensure `pg-rollout-check` exists on `npmjs.com` (via an initial authenticated manual `npm publish` or `npm stage publish` placeholder from the maintainer's account) before **Package -> Settings -> Trusted publishing** becomes available on `npmjs.com`
- [ ] Configure **npm Trusted Publishing (OIDC)** on `npmjs.com` for package `pg-rollout-check` bound to GitHub Actions owner `mark-taeyoung`, repository `pgrollout`, workflow `release.yml`, and environment `npm-release` (do not store long-lived `NPM_TOKEN` secrets; do not set `registry-url` in `actions/setup-node` in `release.yml`)
- [ ] Under Trusted Publisher **Allowed actions** on `npmjs.com`, ensure direct `npm publish` is enabled if publishing directly from CI (configs created in 2026 may default to `npm stage publish` only), and complete a publish within 48 hours of creating an unvalidated Trusted Publisher config
- [ ] Enable GitHub `npm-release` environment with required maintainer review approval and `v*.*.*` tag deployment policy
- [ ] Enable GitHub branch protection on `main` requiring CI checks (`Lint, Typecheck, Unit Tests & Build (Node 22)`, `Lint, Typecheck, Unit Tests & Build (Node 24)`, `Real PostgreSQL Integration & Examples E2E`)
- [ ] Pin third-party GitHub Actions in `.github/workflows/` to immutable commit SHAs for higher OpenSSF Scorecard compliance

## 4. Tag & Release Execution (Requires Explicit Maintainer Approval)

- [ ] Create annotated signed tag matching `package.json` version (for example `v0.1.0-rc.1` or `v0.1.0`): `git tag -s vX.Y.Z -m "vX.Y.Z"`
- [ ] Push tag to trigger `.github/workflows/release.yml` (prerelease tags containing `-` such as `v0.1.0-rc.1` automatically publish with `--tag next` and `--prerelease`)
- [ ] Approve the `npm-release` GitHub environment deployment when prompted
- [ ] Verify npm provenance attestation on `https://www.npmjs.com/package/pg-rollout-check`
- [ ] Verify published GitHub Release notes and CLI `npm install -g pg-rollout-check@X.Y.Z`
