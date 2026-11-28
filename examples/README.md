# Real Chess-Results export used for parser validation

`chessResultsList_init.xlsx` is the file provided by the project owner for the tournament:

**Circuito Internacional Femenino 2026 She Plays**  
Club Talca, Chile · 4–7 November 2026 · Chess-Results `tnr1473542`

That file was exported from the **tournament details** view. It contains only the event metadata, organizer/arbiter information and the source URL. It does **not** contain the player table.

To import the tournament in Rookmark:

1. Open the original Chess-Results page.
2. Open **Ranking list** (or **Starting rank list**).
3. Use **Export to Excel (.xlsx)**.
4. Select both the details file and the standings file in Rookmark's import dialog.

Rookmark recognizes the details file, extracts the tournament name, date, federation and source URL, and combines them with the player rows from the standings file. The import dialog labels each selected file, shows its detected round and clearly marks starting lists, partial rankings and final rankings. Later snapshots can be added through **Update data** and are merged incrementally into the same tournament. The interface warns when selected files belong to different tournaments. A details-only file is rejected with an actionable message instead of a generic parse error.

No player-level export from this real event is stored in this repository. Additional XLSX files saved locally in this folder are ignored by Git so that participant data is not published accidentally.
