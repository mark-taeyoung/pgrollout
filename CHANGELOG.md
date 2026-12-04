# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-04

### Added
- Declarative `rollout-check.json` (`schemaVersion: "1"`) with strict Zod v4 validation, JSON Schema (`schemas/rollout-check.schema.json`), and default path-traversal containment.
- Ephemeral PostgreSQL lifecycle management via `@testcontainers/postgresql` with cryptographically random per-run credentials and deterministic container cleanup.
- Isolated per-scenario database provisioning (`pgrc_a_*`, `pgrc_b_*`, `pgrc_c_*`) across Scenario A (Baseline Verification), Scenario B (Backward Compatibility), and Scenario C (Candidate Compatibility).
- Deterministic SQL fixture loading and read-only (`BEGIN TRANSACTION READ ONLY`) boolean SQL data integrity assertions (`when: "after-candidate" | "both"`).
- Shell-less subprocess runner (`spawn(..., { shell: false })`) with allowlisted environment inheritance, forced ephemeral database variable precedence, bounded output capture, per-command timeouts, and POSIX process-group termination.
- Factual PostgreSQL `SQLSTATE` error observation via server log prefix (`log_line_prefix='[pgrollout:%d:%e] '`) and PostgreSQL `DatabaseError` wire extraction, mapped against PostgreSQL Appendix A condition names.
- `SecretRedactor` scrubbing connection URIs, passwords, and token shapes from reports and captured subprocess output.
- CLI commands `init` (`raw-sql`, `prisma`, `drizzle` templates), `validate`, and `run` with `--format text|json`, `--verbose`, `--allow-external-paths`, `--postgres-image`, and CI exit codes (`0`, `1`, `2`).
- Versioned machine-readable JSON report (`reportSchemaVersion: "1"`) and aligned terminal report explicitly listing unverified areas.
- Standalone runnable examples (`examples/raw-sql`, `examples/prisma`, `examples/drizzle`, `examples/github-actions`).
- Architecture decision records (`docs/adr/`), competitive research (`docs/research/competitive-analysis.md`), security model (`docs/security-model.md`), troubleshooting guide, and release checklist.

[Unreleased]: https://github.com/mark-taeyoung/pgrollout/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/mark-taeyoung/pgrollout/releases/tag/v0.1.0
