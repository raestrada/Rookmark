---
name: rookmark-coach-dossier
description: >-
  Generate a polished 3-page editorial PDF coaching dossier from a Rookmark SQLite backup
  for any tracked player and coach, combining Layer 1 Stockfish potential/process analytics
  (Trim85 ACPL, P85 ceiling, advantage vs. conversion, blunder anatomy), Layer 2 Maia-3 ONNX
  human Elo and move highlights (mature, creative, practical venom), and stylized non-realistic
  editorial illustrations. Use when the user provides a Rookmark `.sqlite` file and asks for a
  player report, diagnostic PDF, or training dossier for a coach/teacher.
---

# Rookmark Coach Dossier (PDF)

Produces a 3-page A4 pedagogical coaching report tailored to a specific player and coach/mentor, grounded strictly in real data from a Rookmark `.sqlite` backup.

## Files in This Skill

- [analyze_player_db.py](./scripts/analyze_player_db.py) — Read-only SQLite extractor computing Layer 1 (Stockfish / process) + Layer 2 (Maia-3 ONNX) + anonymous cohort benchmarks.
- [render_pdf.py](./scripts/render_pdf.py) — Embeds base64 editorial illustrations and exports the 3-page PDF using headless Chrome/Chromium/Edge.
- [dossier_template.html](./resources/dossier_template.html) — Canonical 3-page A4 HTML/CSS template using Rookmark's palette (`#f4efe3`, `#112a24`, `#d95738`, `#c99737`, `#2e7d5b`).
- [methodology.md](./references/methodology.md) — Complete theoretical background (Maia-1/2/3, Regan/Guid & Bratko quantiles, Iqbal aesthetics), exact Layer 1 & Layer 2 formulas, OTB calibration, saturation rules, and coaching principles.

## Workflow

### 1. Identify the Player & Extract Real Metrics

Always open the backup read-only (the script enforces `?mode=ro`).

- To discover players when the name/ID is ambiguous:
  ```bash
  python .agents/skills/rookmark-coach-dossier/scripts/analyze_player_db.py --db "<path.sqlite>" --list-players
  ```
- To compute full Layer 1 + Layer 2 metrics and save a JSON snapshot in your conversation scratch directory (never inside the git repo):
  ```bash
  python .agents/skills/rookmark-coach-dossier/scripts/analyze_player_db.py \
    --db "<path.sqlite>" \
    --player "<player_id | fide_id | name>" \
    --out "<scratch>/player_report.json"
  ```
- **Performance note:** `analyze_player_db.py` automatically reuses any `humanLens` JSON already cached inside `game_analyses.analysis_json` (saved by Rookmark `v0.26.0+`). For uncached games, it runs batched CPU inference with `maia3_simplified.onnx` (cached in the OS temp folder). Use `--skip-maia` only for quick Layer-1 smoke checks.
- **Saturation rule:** If `layer2Maia.saturatedTop` is `true` (`maiaBlitzElo >= 2360`, common for `1800+` FIDE classical players), explain explicitly that Maia-3 is trained on Lichess Blitz and anchor the report on Stockfish P85 + move highlights rather than quoting a capped Maia Elo.

### 2. Generate Editorial Illustrations (Non-Realistic)

Use the `image-generator` subagent to create **2 warm editorial illustrations** in a non-realistic painterly gouache & fine-ink style (Kinfolk / The New Yorker aesthetic, palette `#f4efe3`, `#112a24`, `#d95738`, `#d9a94e`, **zero text, zero badges, zero logos, zero watermarks**):

1. **Cover (3:2 landscape):** The player on the left (terracotta knit cardigan) and the coach/mentor on the right (deep forest-green sweater/overshirt) studying a wooden Staunton chessboard with subtle antique-gold geometric constellation arcs hovering over the pieces.
   - If the user uploaded reference photos of the player and/or coach, pass those paths to `image-generator` and describe distinctive non-photorealistic features (hair, glasses or no glasses, beard, expression) so both remain clearly recognizable while keeping the exact illustrated style.
2. **Conceptual vignette (4:3 landscape, clean warm cream background `#f7f2e7`):** A small dark forest-green wooden chess knight casting a tall soft shadow of a crowned queen in forest green and antique gold, symbolizing hidden potential and growth ceiling.

### 3. Draft the 3-Page Pedagogical HTML (Outside the Git Repo)

Copy [dossier_template.html](./resources/dossier_template.html) into `<scratch>/dossier_<slug>.html` and replace every placeholder with verified numbers from `player_report.json`:

- **Page 1 — Cover & Executive Diagnosis:** Dedicated badge for the coach, player metadata, cover illustration, paradox summary (why raw score/accuracy hides true understanding), standout tournament/competitive callout box (e.g., an official qualifier or a `0 ??` event from `events`), 3 KPI cards, and concise methodology strip.
- **Page 2 — Where the Player Shines (`Maia-3 × Stockfish`):** Two inline SVG cards (Trim85 ACPL by phase + Base vs. Ceiling vs. anonymous cohort benchmarks — **never expose names of other minors**), deep forest-green Maia-3 validation banner, and **5 concrete tournament gems** (favoring `creative`, `mature`, and `venom` moves even in drawn/lost games).
- **Page 3 — Blunder Anatomy & Coaching Roadmap:** Stacked SVG blunder bars (by phase & by context `winning`/`equal`/`losing`), knight-to-queen vignette, 2 contrasting competitive mode cards (e.g., peers vs. stronger events), 3 concrete error patterns, **4 actionable training lines** addressed to the coach (check grammatical gender agreement in Spanish/English!) including **ZPD sparring clone Elo** (`learningElo = round₂₅(Elo + 75)`, or `Elo − 50` if weakness score `< 30%`, `challengeElo ≤ Elo + 180`) and matching topics for Rookmark's `/training` and `/exercises` modules, and closing quote banner.

### 4. Export PDF & Visually Verify All 3 Pages

Render the final PDF (keep generated PDFs and scratch HTML outside the repository, e.g., in `Downloads/` plus an optional artifact backup):

```bash
python .agents/skills/rookmark-coach-dossier/scripts/render_pdf.py \
  --html "<scratch>/dossier_<slug>.html" \
  --cover "<path_to_cover_image>" \
  --vignette "<path_to_vignette_image>" \
  --out "<Downloads>/Informe_<Player>_para_<Coach>.pdf"
```

**Mandatory visual check:** Call `read_file` on the generated PDF and verify every page:

- Exactly **3 A4 pages** (no 4th overflow page, no clipped footers).
- Clean inline `<strong>` formatting (no accidental line breaks inside cards).
- Crisp framing of the cover portrait and vignette, accurate accents/diacritics, and numbers matching `player_report.json`.
- If any layout flaw appears, fix the HTML/CSS, re-run `render_pdf.py`, and inspect again before replying to the user.
