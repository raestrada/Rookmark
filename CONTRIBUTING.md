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
npm run check:i18n
npm test
npm run build
```

- `npm run check:i18n` validates key parity and ICU message syntax across all 11 supported locales.
- `npm test` runs the Vitest suite (spreadsheet parsing, PGN handling, engine analysis, and player profiling).
- `npm run build` runs TypeScript typechecking (`tsc -b`) and the Vite PWA production build.

## Guidelines

- **Local-first & privacy-first**: Never introduce telemetry, tracking, or backend dependencies.
- **No scraping**: Rookmark must never scrape or bypass access controls on Chess-Results or third-party sites.
- **License**: All contributions are licensed under `AGPL-3.0-or-later` (see [LICENSE](LICENSE)).
