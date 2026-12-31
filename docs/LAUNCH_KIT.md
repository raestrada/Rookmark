# Rookmark Launch Kit (Copy & Paste)

A low-effort, high-signal kit to share [rookmark.app](https://rookmark.app/) in the places where competitive chess players, coaches, and local-first builders actually hang out.

---

## 1. GitHub Discovery (2 minutes)

Go to **Settings → About** on `github.com/raestrada/Rookmark`:

- **Website:** `https://rookmark.app`
- **Description:** `Local-first chess workbench in your browser: Maia ONNX clone simulator, Swiss Monte Carlo predictor, batch Stockfish WASM PGN analyzer, Chess-Results viewer, and SRS mistake trainer.`
- **Topics:** `chess`, `stockfish`, `webassembly`, `sqlite`, `local-first`, `pwa`, `maia`, `onnx`, `pgn`, `fide`, `chess-results`, `swiss-tournament`, `lichess`, `react`, `typescript`

---

## 2. Hacker News — `Show HN`

- **URL:** `https://rookmark.app/`
- **Title:** `Show HN: Rookmark – Local-first chess workbench (Stockfish WASM, Maia ONNX, SQLite)`
- **First comment:**

```text
Hi HN, I built Rookmark (https://rookmark.app) — a free, open-source (AGPLv3), local-first chess workbench that runs entirely in the browser with no account and no backend required for core features.

What it does:
- Imports Chess-Results XLSX/XLS/CSV tournament exports (multilingual) and merges multiple round snapshots into a local SQLite database (sql.js in IndexedDB).
- Runs Stockfish 19 Lite WASM in a Web Worker for batch PGN analysis, ECO classification, phase accuracy/ACPL, FEN position search, and spaced-repetition (SRS) mistake drills.
- Simulates Swiss tournaments using a Davidson (1970) ternary win/draw/loss model with up to 3,000 Monte Carlo iterations and OLS Stockfish-to-FIDE calibration.
- Builds "cognitive clones" of players so you can watch clone-vs-clone matches or spar against a rival using Boltzmann MultiPV sampling or an optional browser-side Maia ONNX model.
- Optional BYOK OpenRouter integration lets an AI assistant query your local SQLite DB + Stockfish WASM to generate coaching reports.

Source: https://github.com/raestrada/Rookmark
Happy to answer questions about the WASM/SQLite architecture or the tournament model!
```

---

## 3. Reddit

Post to **one subreddit at a time** (wait a day or two between posts). Attach the suggested screenshot from `public/art/showcase/`.

### r/chess (Image: `public/art/showcase/tournament-sim.webp` or `sim-live.webp`)

- **Title:** `I built a free, local-first chess workbench in the browser (Chess-Results viewer, Swiss predictor, unlimited Stockfish WASM analysis, Maia clone simulator)`
- **Body:**

```text
I got tired of juggling spreadsheets from Chess-Results, rate-limited PGN analysis, and separate tools to track club/tournament players, so I built Rookmark: https://rookmark.app/

Everything runs locally in your browser (SQLite + Stockfish WASM + optional Maia ONNX). No account required and your files stay on your device.

Main things it can do:
- Import Chess-Results Excel/CSV standings and follow players across events
- Run Swiss tournament simulations (up to 3,000 Monte Carlo runs + realistic round scenario)
- Batch-analyze PGNs offline with Stockfish 19 Lite WASM (no daily limit)
- Build a human-like clone of any player (Maia ONNX) to simulate matches or spar against them
- Train your blunders with spaced repetition (SRS) and search any FEN in your library

It’s free and open source (AGPLv3): https://github.com/raestrada/Rookmark
Would love feedback from tournament players and coaches!
```

### r/ComputerChess (Image: `public/art/showcase/sim-live.webp`)

- **Title:** `Rookmark: browser-side Stockfish 19 Lite WASM + Maia ONNX player clone simulator & Davidson Swiss predictor`
- **Body:**

```text
Sharing Rookmark (https://rookmark.app/), an open-source local-first chess workbench (React + sql.js WASM + Stockfish WASM + ONNX Runtime Web).

A few parts that might interest r/ComputerChess:
- Cognitive player clones combining opening repertoire, phase accuracy, and style profiling with Boltzmann MultiPV sampling or optional browser-side Maia ONNX inference.
- Live clone-vs-clone matches and N-game series with real-time Monte Carlo win/draw/loss projection.
- Swiss tournament prediction using a Davidson (1970) ternary model, Bayesian shrinkage, recency weighting, and OLS Stockfish-to-FIDE calibration.
- Full batch PGN analysis in a Web Worker persisted to SQLite in IndexedDB.

Repo: https://github.com/raestrada/Rookmark
```

### r/opensource (Image: `public/art/showcase/analysis-workbench.webp`)

- **Title:** `Rookmark – Open-source (AGPLv3), 100% local-first chess workbench in the browser`
- **Body:**

```text
Built Rookmark (https://rookmark.app/), an offline-capable PWA for competitive chess players and coaches. No signups, no telemetry, portable `.sqlite` backup/restore in IndexedDB.

Features: Chess-Results XLSX/CSV import, batch Stockfish 19 Lite WASM PGN analysis, SRS mistake trainer, Swiss Monte Carlo simulator, Maia ONNX player clones, 11 languages (including RTL Arabic), and optional BYOK OpenRouter coaching reports.

Source: https://github.com/raestrada/Rookmark
```

---

## 4. Lichess Forums / Grupos de entrenadores (Español)

- **Título:** `Creé una herramienta gratis y sin registro para torneos Chess-Results, análisis Stockfish masivo y simulador suizo`
- **Cuerpo:**

```text
Buenas a todos,

Comparto Rookmark (https://rookmark.app/), una aplicación web gratuita y de código abierto que corre 100% en tu navegador (sin crear cuenta ni subir archivos a servidores).

La armé para seguir torneos, alumnos y partidas en un solo lugar:
- Importa planillas Excel/CSV de Chess-Results en español y une rondas automáticamente.
- Analiza bibliotecas PGN completas con Stockfish WASM directo en tu PC (sin límite diario).
- Simula torneos suizos con Monte Carlo para ver probabilidades de podio.
- Crea clones de jugadores (con Maia ONNX opcional) para simular o practicar contra un rival.
- Convierte tus errores en ejercicios con repetición espaciada (SRS).

Guías en español:
- Visor Chess-Results: https://rookmark.app/es/visor-chess-results/
- Simulador suizo: https://rookmark.app/es/simulador-torneo-suizo/
- Analizador PGN Stockfish: https://rookmark.app/es/analizador-pgn-stockfish/
- Clon de ajedrez Maia: https://rookmark.app/es/clon-ajedrez-maia/

Código fuente: https://github.com/raestrada/Rookmark
Cualquier sugerencia o bug es bienvenido.
```

---

## 5. X / LinkedIn (short post + `public/art/showcase/sim-live.webp`)

### English

```text
I built Rookmark — a free, local-first chess workbench that runs 100% in your browser.

• Import Chess-Results Excel/CSV standings
• Batch-analyze PGNs with Stockfish WASM (no limits)
• Simulate Swiss tournaments (3,000 Monte Carlo runs)
• Spar against player clones powered by Maia ONNX
• Portable SQLite DB, zero accounts, open source (AGPLv3)

Try it: https://rookmark.app/
Code: https://github.com/raestrada/Rookmark
```

### Español

```text
Creé Rookmark: una mesa de trabajo de ajedrez gratis y 100% local en tu navegador.

• Importa Excel/CSV de Chess-Results
• Analiza PGN en lote con Stockfish WASM (sin límites)
• Simula torneos suizos con Monte Carlo
• Juega contra clones de jugadores (Maia ONNX)
• Base SQLite local, sin cuenta y código abierto (AGPLv3)

Pruébala: https://rookmark.app/
Código: https://github.com/raestrada/Rookmark
```

---

## 6. Free Directories (Submit once, passive traffic forever)

- **AlternativeTo:** List as an alternative to `ChessBase`, `Lichess Analysis Board`, `Chess-Results`.
- **SaaSHub / OpenSourceAlternative:** Use the short description from section 1.
- **Google Search Console:** Submit `https://rookmark.app/sitemap.xml` so the 8 new EN/ES guide pages get indexed quickly.
- **Best screenshots to upload:** `public/art/showcase/sim-live.webp`, `tournament-sim.webp`, `analysis-workbench.webp`, `player-profile.webp`.
