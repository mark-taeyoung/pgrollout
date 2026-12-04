# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `0.1.x` | Yes |

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public GitHub issues.

Report vulnerabilities privately through **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab).

Please include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal reproduction configuration
- Affected versions of `pg-rollout-check`, Node.js, and Docker/PostgreSQL

You can expect an acknowledgment within 72 hours and status updates while the issue is investigated and patched.

## Security Model & Known Boundaries

For detailed information on subprocess isolation, credential redaction, path containment, Docker network exposure, and the trusted-code execution model (including why `pg-rollout-check` must not be run in privileged CI on untrusted pull request forks), read [docs/security-model.md](./docs/security-model.md).
