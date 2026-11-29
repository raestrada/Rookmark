# Rookmark

**Your chess. Bookmarked.**

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)
[![Deploy to GitHub Pages](https://github.com/raestrada/Rookmark/actions/workflows/deploy.yml/badge.svg)](https://github.com/raestrada/Rookmark/actions/workflows/deploy.yml)

**Live app:** <https://rookmark.app/>

Rookmark is a private, local-first chess tournament companion for players and families. Import tournament spreadsheets you downloaded yourself, explore standings with advanced filters, follow players, bring in PGN or public Lichess games, and analyze every move with Stockfish running entirely in your browser.

No account. No application server. No remote database. No scraping service.

![Rookmark](public/art/rookmark-hero.webp)

## What works in v0.1

- Import XLSX, XLS or CSV tournament lists with multilingual column detection.
- Add later round snapshots to the same tournament without duplicating players.
- Detect starting lists, intermediate rankings and final rankings, with round and completeness status.
- Normalize players, FIDE IDs, federation, title, birth year, FIDE rating, national rating, score, performance and rank.
- Filter by name, age, FIDE Elo, national Elo, federation, title, followed players and rating availability.
- Follow players across imported tournaments.
- Review a tournament-only competition scorecard (weighted score, average performance, best rank, podiums, score spread) and per-tournament results in the Tournaments tab, without a PGN.
- Store everything in a real SQLite database persisted inside the browser.
- Import PGN files or pasted PGN, including multi-game files.
- Detect duplicate games across sources by player names and full move sequence, even when PGN headers, comments or clocks differ.
- Clean existing duplicates automatically and notify before opening the preserved copy.
- Delete saved games from the analysis library, the open game, a player's Games tab or the Following linked-games list, including their Stockfish analysis and player links.
- Load public Lichess games by URL/ID or from a broadcast round game link, with a direct link to any player's Lichess profile.
- Play back a game on a responsive board with move navigation and keyboard shortcuts.
- Run Stockfish WASM locally, evaluate positions, show three principal variations in SAN and analyze a full game.
- Annotate the board live while the review runs using standard chess notation (`!`, `=`, `?!`, `?`, `??`) instead of gamified ratings.
- Report evaluations from White's perspective, state whether White or Black is ahead, and flip the evaluation bar with the board.
- Save completed game analyses in SQLite so reopening a game restores the report immediately.
- Link games to followed players and show those games on the Following page.
- Calculate accuracy, average centipawn loss, blunders, mistakes, inaccuracies and the key turning point.
- Attempt a verified move-for-move match against the Lichess OTB masters database.
- Install as a PWA and reopen the app offline.
- Use the tablet layout automatically on touch tablets of any size, with a force-tablet override in Settings.
- Open a player dashboard with FIDE profile refresh, rating evolution charts, opening repertoire and playing-style metrics.
- Detect openings locally by ECO code and family from the move sequence.
- Ask an optional AI Coach about a followed player using your own OpenRouter API key, with generated HTML reports.
- Use the interface in 11 locales with full RTL support for Arabic.

## Privacy and data flow

- Imported spreadsheets and PGN files never leave the device.
- The database is SQLite compiled to WebAssembly and persisted in IndexedDB.
- Stockfish and its WASM binary run in a local Web Worker.
- There is no analytics, advertising, account system or remote storage.
- A network request to Lichess is made only when the user explicitly loads a Lichess game, searches a Lichess username, or asks to check the Lichess masters database.
- FIDE ratings are refreshed through Lichess's public CORS-enabled FIDE mirror only when the user requests it.
- The AI Coach is opt-in. It sends the selected player's local context to OpenRouter only after you add your own API key. The key is stored in your browser's `localStorage` and is never sent anywhere except OpenRouter.
- A `.sqlite` backup can be downloaded and restored from Settings.
- If the local database cannot be opened, a recovery screen offers to download the raw SQLite backup before resetting the local database.

## Important scope

Rookmark does **not** scrape Chess-Results or download tournament data on the user's behalf. It is a local viewer for files the user is entitled to use. It is not affiliated with Chess-Results, FIDE, Lichess or the Stockfish project.

The rules of the source site still apply. Do not use Rookmark to republish a tournament database or other users' personal data. Published games, ratings and player information can be subject to separate rights and privacy obligations.

## Stack

- React 19, TypeScript and Vite
- React Intl / ICU MessageFormat
- SQLite via `sql.js`, persisted in IndexedDB
- SheetJS for spreadsheet parsing
- chess.js for game validation and replay
- Stockfish Multi-Variant 2019-08-15 compiled to WebAssembly
- Vite PWA
- Vitest

## Development

Requirements: Node.js 22 or newer.

```bash
npm ci
npm run dev
```

Validation:

```bash
npm run check:i18n
npm test
npm run build
npm run preview
```

`npm run check:i18n` verifies key parity, UTF-8 JSON and ICU syntax for all 11 locales. `npm test` covers multilingual spreadsheet parsing and PGN validation.

## GitHub Pages

The app is deployed automatically from `main` by `.github/workflows/deploy.yml`:

1. Push to the `main` branch.
2. Keep **Settings → Pages → Source** set to **GitHub Actions**.
3. The workflow validates, builds and deploys the static site.

The production site is served at <https://rookmark.app/> through a custom domain. Vite uses a relative base, so the same build also works at `https://<user>.github.io/Rookmark/` without configuration. Hash routing keeps deep links working without server-side rewrites.

## How tournament import works

One import produces one tournament. You can select multiple XLSX/CSV files for the same event; their player lists are merged. Rookmark scans up to the first 60 rows of each sheet for a recognizable player table and supports aliases in English, Spanish, Portuguese, French, German and several additional languages.

The import dialog previews every selected file and labels it as a **player list**, **tournament information** or **no player table**. Chess-Results tournament-details exports are used to recover the name, date, federation and source URL; combine that file with the ranking or starting-list export to import the players. A details-only file produces an actionable explanation instead of a generic parse error.

Chess-Results exports are snapshots. Rookmark detects `Starting rank`, `Ranking list after N Rounds` and `Final Ranking after N Rounds`. Each file is merged into the same tournament using the source key, tournament name, federation and year. This means you can import a starting list now and add round rankings or the final ranking later from **Update data**. The database keeps the most recent values for each player, preserves information such as FIDE IDs and birth years from other snapshots, and records which snapshots have been imported. The tournament header clearly shows **Final** or **Not final**, the current round and the imported snapshots.

Typical Chess-Results-style columns supported:

- `No.`, `Rk.`, `Rank`
- `Name`, `Nombre`, `Nome`, `Spieler`
- `FideID`, `FIDE ID`
- `FED`, `Federation`
- `Rtg`, `RtgI`, `RtgN`, `FIDE Elo`, `National Elo`
- `Brth`, `Birth year`
- `Pts.`, `Points`, `Puntos`
- `Rp`, `Performance`
- `Club/City`

A sheet containing a ranking and another containing a starting list are merged by player name, FIDE ID, federation and birth year.

Age is approximate when the source only contains a birth year. It is calculated against the tournament year.

## Lichess matching

Chess-Results over-the-board games are not globally indexed by player on Lichess. Rookmark therefore offers:

1. Direct import from a known Lichess game URL/ID or a Lichess broadcast game URL. For broadcasts, Rookmark fetches the round PGN once, identifies the requested game by its `GameURL` header and keeps the original broadcast link.
2. A direct link to a player's public Lichess profile. Lichess requires a custom identifying `User-Agent` for its game-list API, which a static browser application cannot set; Rookmark does not route around that policy with a proxy.
3. A best-effort masters lookup using the exact move sequence. A match is only shown after verifying the complete move list. Not finding a match does **not** mean the game is absent from Lichess.

## Local analysis

Stockfish is started only when the analysis workspace is opened. The bundled build is single-threaded and intentionally avoids COOP/COEP requirements, which GitHub Pages cannot configure.

Full-game analysis evaluates every position up to the selected depth. Accuracy is derived from the average drop in win probability; centipawn loss remains visible for reference. Deeper settings take longer and are hardware-dependent.

## Project structure

```text
src/
  components/      shared UI, board, analysis workspace
  contexts/        locale, theme, database and toast providers
  db/              SQLite schema, repositories and demo data
  engine/          Stockfish worker client and analysis metrics
  i18n/messages/   11 ICU catalogs
  lib/             parsing, PGN, Lichess, formatting
  pages/           application routes
  styles/          design system and responsive styles
public/
  art/             generated editorial artwork
  engine/          Stockfish worker, JS and WASM
  icons/           Rookmark app icons
```

## Known limitations

- The MVP imports player lists; pairing sheets are not yet normalized into round-by-round tournament games.
- Cross-device sync is intentionally absent. Use the SQLite backup.
- Player identity relies on FIDE ID where available and falls back to normalized name metadata. Manual aliases are a future feature.
- The bundled Stockfish is an older single-threaded build. It is reliable on static hosting but not as fast as current multi-threaded Stockfish.
- The board uses the open-source Lichess cburnett piece set, attributed in `public/pieces/LICENSE.md`.
- Lichess masters matching covers top OTB games only and is best-effort.
- The app does not fetch or publish Chess-Results data.

## Contributing

Bug reports, feature requests and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow and [SECURITY.md](SECURITY.md) to report vulnerabilities privately. Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Rookmark is licensed under the **GNU Affero General Public License v3.0 or later** (AGPL-3.0-or-later). See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The AGPL is a free, OSI-approved copyleft license. It lets anyone use, study, share and improve Rookmark, including commercially, but requires anyone who distributes it or offers it as a network service to publish their modified source under the same license. This keeps the project open and prevents a closed-source or SaaS-only fork from taking the work without contributing back.

The AGPL is compatible with the bundled Stockfish WASM, which is GPLv3. If you need terms other than the AGPL for a commercial or proprietary integration, open an issue to discuss a separate license.

Rookmark is an independent project. The generated brand artwork lives in `art-source/`; optimized deployment assets are under `public/`.
