# Contributing to Rookmark

Thanks for taking the time to improve Rookmark. This project is local-first and privacy-first: changes that add tracking, remote storage, scraping or hidden network calls will not be accepted.

## Before you start

- Search existing issues and pull requests before opening a new one.
- For large features or refactors, open an issue first so the approach can be discussed.
- Never include API keys, personal player data, private tournament files or other secrets in a commit, issue or screenshot.

## Development setup

Requirements: Node.js 22 or newer.

```bash
npm ci
npm run dev
```

Run the full validation suite before opening a pull request:

```bash
npm run check:i18n
npm test
npm run build
```

- `check:i18n` verifies key parity, UTF-8 JSON and ICU syntax across all 11 locales.
- `test` covers spreadsheet parsing, PGN validation and analysis metrics.
- `build` runs TypeScript and the production Vite/PWA build.

## Pull requests

- Keep changes focused. Separate unrelated refactors from behavior changes.
- Follow the existing structure, naming and formatting of the surrounding code.
- Add or update tests when behavior changes.
- Update the README and `THIRD_PARTY_NOTICES.md` when you add a dependency or asset.
- Describe what changed, why it changed and how you verified it.
- UI changes should work in both light and dark themes and should not break RTL layouts.

## Licensing of contributions

Rookmark is licensed under AGPL-3.0-or-later. By submitting a contribution you agree that it is your own work or that you have the right to submit it, and that it may be distributed under the project's license.

Do not copy code or assets from projects whose licenses are incompatible with AGPL-3.0-or-later. New third-party assets must be attributed in `THIRD_PARTY_NOTICES.md`.

## Reporting bugs and security issues

- Use the issue templates for reproducible bugs and feature requests.
- Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
