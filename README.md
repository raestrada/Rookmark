# Rookmark

[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/raestrada/Rookmark/badge)](https://securityscorecards.dev/viewer/?uri=github.com/raestrada/Rookmark)

**Your chess. Bookmarked.** · **[Try Rookmark live → rookmark.app](https://rookmark.app/)**

Rookmark is a modern local-first chess tournament workbench and PGN analyzer for competitive players, coaches, and academies. Import your own Chess-Results spreadsheets, follow players across events, sync official FIDE ratings, batch-analyze PGN libraries with Stockfish WASM, track performance evolution over time, and generate structured HTML coaching reports via OpenRouter — all inside your browser.

No account. Core analysis runs locally in your browser. Optional FIDE/Chess-Results lookup uses the bundled proxy worker when enabled; optional AI coaching uses OpenRouter and optional backup uses Google Drive.

![Rookmark](public/art/rookmark-hero.webp)

## Feature Guides

- [Chess-Results Viewer & Excel/CSV Analyzer](https://rookmark.app/chess-results-viewer/) ([Español](https://rookmark.app/es/visor-chess-results/))
- [Swiss Chess Tournament Simulator (Monte Carlo)](https://rookmark.app/swiss-tournament-simulator/) ([Español](https://rookmark.app/es/simulador-torneo-suizo/))
- [Free Stockfish WASM PGN Analyzer & SRS Trainer](https://rookmark.app/stockfish-pgn-analyzer/) ([Español](https://rookmark.app/es/analizador-pgn-stockfish/))
- [Play Against a Chess Clone & Maia ONNX Simulator](https://rookmark.app/maia-chess-clone/) ([Español](https://rookmark.app/es/clon-ajedrez-maia/))

## Showcase

| Live Clone Match Simulator (Maia ONNX)                           | Swiss Tournament Simulator (Monte Carlo)                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------- |
| ![Live Clone Match Simulator](public/art/showcase/sim-live.webp) | ![Swiss Tournament Simulator](public/art/showcase/tournament-sim.webp) |

| Batch Stockfish WASM PGN Analyzer                                  | Player Profile & Evolution                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------------- |
| ![Analysis Workbench](public/art/showcase/analysis-workbench.webp) | ![Player Profile](public/art/showcase/player-profile.webp) |

| Opening Tree                                           | SRS Mistake Trainer                                          |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| ![Opening Tree](public/art/showcase/opening-tree.webp) | ![Mistake Trainer](public/art/showcase/mistake-trainer.webp) |

## Key Features

### Chess-Results & Tournament Standings

- **Multilingual XLSX / XLS / CSV import**: Parses English, Spanish, Portuguese, French, German, and additional Chess-Results exports locally.
- **Multi-snapshot merging**: Combine starting lists, intermediate round rankings, and final rankings into a single tournament without duplicating players.
- **Fast filtering & highlighting**: One-click category chips (`U12`, `U14`, `U16`, `U18`, `2000+`, `Following only`), sortable columns with direction indicators, and automatic row highlighting for followed players.

### Stockfish WASM Analysis & PGN Workbench

- **Single-game & batch analysis**: Analyze individual games or entire player libraries in a local Web Worker without uploading a single move.
- **Deep chess metrics**: Local ECO opening/defense classification (`A00–E99`), phase segmentation (Opening / Middlegame / Endgame), per-phase accuracy & ACPL, and playstyle profiling (tactical, positional, aggressiveness, prophylaxis, endgame, and brilliant `!!` moves).
- **Modern notation & board**: Two-column algebraic move sheet (`# | White | Black`), live evaluation bar, 3 principal variations in SAN, and top/bottom player name + Elo bars.
- **Duplicate detection & Lichess import**: Deduplicates games across imports and supports loading public Lichess games or broadcasts by URL.

### Player & Coach Dashboard

- **FIDE Profile Integration**: Fetch or edit official FIDE ID, birth year, age, and Standard / Rapid / Blitz ratings directly into your local SQLite database.
- **Evolution Charts**: Interactive chronological curves for tournament-by-tournament score percentage and game-by-game Stockfish accuracy.
- **Browser-Only AI Coach (OpenRouter)**: Bring your own OpenRouter API key (stored privately in `localStorage`) to generate Rookmark-styled HTML diagnostic reports and interactive coaching follow-ups grounded in your full SQLite history, with one-click standalone HTML export.

### Privacy & Offline PWA

- **SQLite in IndexedDB**: Powered by `sql.js` (WebAssembly) with portable `.sqlite` backup/restore in **Settings**.
- **Installable PWA**: Core analysis works offline after the one-time Maia-3 ONNX download (cached locally); supports 11 locales including full RTL support for Arabic.

## Privacy & Responsible Use

- Imported spreadsheets, PGN files, Stockfish analyses, and Maia-3 inference stay in your browser/local SQLite database. Optional OpenRouter coaching, Google Drive backup, and the FIDE/Chess-Results proxy send data only when you explicitly enable them.
- Core Rookmark analyzes files you import locally and does not crawl Chess-Results automatically. When you explicitly enable the optional FIDE/Chess-Results lookup or import features, the bundled proxy queries public Chess-Results/FIDE endpoints on your behalf; only use these features for data you are entitled to access.
- Not affiliated with Chess-Results, FIDE, Lichess, OpenRouter, or the Stockfish project.

## Tech Stack

- React 19, TypeScript, and Vite
- React Intl / ICU MessageFormat (11 locales)
- SQLite (`sql.js` WASM) persisted in IndexedDB
- SheetJS (`xlsx`) for spreadsheet parsing
- `chess.js` for PGN validation and replay
- Stockfish 19 Lite WASM (Web Worker)
- OpenRouter browser-only streaming client
- Vite PWA & Vitest

## Development

Requirements: Node.js 22 or newer.

```bash
npm ci
npm run dev
```

Validation:

```bash
npm run format:check
npm run check:i18n
npm run check:csp
npm run security
npm test
npm run build
npm run preview
```

`npm run ci` runs the complete CI suite (formatting, i18n, CSP integrity, audit, secret scanning, Semgrep, Bandit, tests, build). Husky activates a pre-commit hook that runs the same suite on every commit; install the optional Python scanners once with `pipx install semgrep bandit` (or `uv tool install semgrep bandit`).

## GitHub Pages Deployment

1. Push to the `main` branch.
2. In **Settings -> Pages**, select **GitHub Actions** as the source.
3. The workflow in `.github/workflows/deploy.yml` validates i18n, runs tests, builds, and deploys to GitHub Pages.

## License

Rookmark is free software licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** — see [LICENSE](LICENSE) for details.

If you modify Rookmark and run it as a hosted service or commercial web application, AGPLv3 requires you to make the complete corresponding source code of your modified version available under the same license. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party licenses including Stockfish (GPLv3).
