# Contributing to Rookmark

Thank you for your interest in contributing to Rookmark!

## Development Setup

1. Ensure you have **Node.js 22+** installed.
2. Install dependencies:
   ```bash
   npm ci
   ```
3. Start the dev server:
   ```bash
   npm run dev
   ```

## Quality Checks

Before opening a pull request, please run all checks and ensure they pass:

```bash
npm run format:check
npm run check:i18n
npm run check:csp
npm run audit
npm run security:secrets
npm run security:semgrep
npm run security:bandit
npm test
npm run build
```

Or run the exact suite used by GitHub Actions CI and the pre-commit hook in one command:

```bash
npm run ci
```

- `npm run format:check` verifies formatting with Prettier (`npm run format` fixes it).
- `npm run check:i18n` validates key parity and ICU message syntax across all 11 supported locales.
- `npm run check:csp` verifies the Content-Security-Policy meta tag and inline-script hashes in `index.html`.
- `npm run audit` runs `npm audit --audit-level=low`.
- `npm run security:secrets` scans tracked files for leaked credentials with `secretlint` (bundled npm dev dependency).
- `npm run security:semgrep` runs Semgrep (`p/default`, `p/secrets`, `p/typescript`, `p/react`, `p/owasp-top-ten`).
- `npm run security:bandit` runs Bandit on tracked Python files in `.agents/`.
- `npm test` runs the Vitest suite (spreadsheet parsing, PGN handling, engine analysis, and player profiling).
- `npm run build` runs TypeScript typechecking (`tsc -b`) and the Vite PWA production build.

### Pre-commit hook (Husky)

`npm install` / `npm ci` runs the `prepare` script and activates the Husky pre-commit hook, which executes `npm run ci` before every commit so nothing that would fail CI can be committed.

Semgrep and Bandit are Python tools. Install them once locally so the security checks can run:

```bash
pipx install semgrep bandit
# or: uv tool install semgrep bandit
```

The local scripts also try `python3 -m semgrep` / `python3 -m bandit`, `uvx`, and `pipx run` automatically. You can bypass the hook in an emergency with `git commit --no-verify` (CI will still enforce every check on push/PR).

## Guidelines

- **Local-first & privacy-first**: Never introduce telemetry, tracking, or backend dependencies.
- **No scraping**: Rookmark must never scrape or bypass access controls on Chess-Results or third-party sites.
- **License**: All contributions are licensed under `AGPL-3.0-or-later` (see [LICENSE](LICENSE)).
