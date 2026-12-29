# Security Policy

## Local-First Architecture

Rookmark runs 100% in the browser:

- Tournament spreadsheets, PGN files, Stockfish analyses, and `.sqlite` backups are stored locally in IndexedDB.
- OpenRouter API keys are stored only in `localStorage` on the user's device and are never persisted in `.sqlite` exports.
- External network requests are only made when explicitly triggered by the user (e.g., fetching a public Lichess game, refreshing a FIDE profile, or querying OpenRouter with their own API key).

## Supported Versions

Security fixes are applied to the latest released version and the `main` branch.

## AI & Untrusted Content Model

- Imported PGNs, spreadsheets, player names, URLs and AI model responses are treated as untrusted data.
- AI-generated HTML is sanitized with an allowlist before rendering; model output is never executed as code.
- AI SQL tooling only executes read-only `SELECT`/`WITH` queries with explicit write-statement rejection.
- The OpenRouter API key is user-provided and stored locally in `localStorage`; a strict Content-Security-Policy limits script, frame and network origins.
- Prompt injection from imported chess data is treated as a security-relevant bug class, not only a quality issue.

## Automated Security Checks

Every push, pull request and commit is checked with:

- Prettier, TypeScript typechecking, i18n validation, CSP hash verification, Vitest and the production build.
- Secret scanning with `secretlint` (pre-commit + CI), Gitleaks (full git history in GitHub Actions) and Trivy.
- Static analysis with Semgrep (`p/default`, `p/secrets`, `p/typescript`, `p/react`, `p/owasp-top-ten`), Bandit for Python helper scripts, and CodeQL (`security-extended`).
- Dependency auditing with `npm audit`, OSV-Scanner, GitHub Dependency Review and Dependabot (with cooldown windows and automated security updates).
- Trivy filesystem vulnerability, secret and misconfiguration scanning, with SARIF uploaded to GitHub code scanning.
- OpenSSF Scorecard analysis with SARIF uploaded to GitHub code scanning.
- All GitHub Actions are pinned to full commit SHAs and Python scanner versions are pinned in `requirements-security.txt`.

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories:
https://github.com/raestrada/Rookmark/security/advisories/new

Include reproduction steps and affected version. Examples: XSS in PGN/HTML rendering, sanitizer bypasses, unsafe URL handling, secret leakage, or prompt-injection issues with security impact. Please do not open a public issue before coordinated disclosure.
