#!/usr/bin/env python3
"""Read-only analytics extractor for Rookmark SQLite backups.

Computes Layer 1 (Stockfish P85 ceiling, blunder anatomy, phase Trim85,
advantage/conversion, event breakdown, anonymous cohort benchmarks) and
Layer 2 (Maia-3 ONNX human Elo MAP, P85 ceiling, saturation check, and
mature/creative/venom move highlights), reusing cached `humanLens` JSON
when already stored in `game_analyses`.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sqlite3
# subprocess is only used with fixed argv lists below.
import subprocess  # nosec B404
import sys
import tempfile
import unicodedata
import urllib.request
from pathlib import Path
from typing import Any
from urllib.request import pathname2url

import numpy as np

MAIA_MODEL_URL = (
    "https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/main/public/maia3/maia3_simplified.onnx"
)
ELO_GRID = [800, 1200, 1600, 2000, 2450]
MAIA_PRIOR_MEAN = 1600.0
MAIA_PRIOR_SIGMA = 340.0
MAIA_LOG_PROB_FLOOR = 0.008
SATURATION_THRESHOLD = 2360
PIECE_CHANNELS = ["P", "N", "B", "R", "Q", "K", "p", "n", "b", "r", "q", "k"]

NODE_ENCODE_SCRIPT = r"""
import { Chess } from 'chess.js';
import fs from 'node:fs';
const PROMO_ORDER = ['q', 'r', 'b', 'n'];
function mirrorSq(sq) { return `${sq[0]}${9 - Number(sq[1])}`; }
function mirrorUci(u) { return `${mirrorSq(u.slice(0,2))}${mirrorSq(u.slice(2,4))}${u.slice(4)}`; }
function swapCase(s) {
  let o = '';
  for (const c of s) o += (c >= 'A' && c <= 'Z') ? c.toLowerCase() : (c >= 'a' && c <= 'z') ? c.toUpperCase() : c;
  return o;
}
function sqIdx(sq) { return (Number(sq[1]) - 1) * 8 + (sq.charCodeAt(0) - 97); }
function uciToIdx(u) {
  const promo = u[4]?.toLowerCase();
  if (promo) {
    const pIdx = PROMO_ORDER.indexOf(promo);
    if (pIdx < 0) return -1;
    const f1 = u.charCodeAt(0) - 97, f2 = u.charCodeAt(2) - 97;
    return 4096 + (f1 * 8 + f2) * 4 + pIdx;
  }
  return sqIdx(u.slice(0,2)) * 64 + sqIdx(u.slice(2,4));
}
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = {};
for (const fen of input) {
  try {
    const ch = new Chess(fen);
    const mir = ch.turn() === 'b';
    const board = ch.fen().split(' ')[0];
    const canBoard = mir ? board.split('/').reverse().map(swapCase).join('/') : board;
    const leg = {};
    for (const m of ch.moves({ verbose: true })) {
      const u = `${m.from}${m.to}${m.promotion ?? ''}`;
      leg[u] = uciToIdx(mir ? mirrorUci(u) : u);
    }
    out[fen] = { b: canBoard, m: mir, l: leg };
  } catch { out[fen] = null; }
}
process.stdout.write(JSON.stringify(out));
"""


def norm_text(value: str | None) -> str:
    if not value:
        return ""
    decomposed = unicodedata.normalize("NFKD", value)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", " ", stripped.lower()).strip()


def round5(val: float) -> int:
    return int(round(val / 5.0) * 5)


def clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def elo_from_acpl(acpl: float) -> int:
    # Paper 01 Eq. 3 / src/engine/strengthModel.ts empirical FIDE OTB-to-ACPL curve
    raw = 4237.82 - 659.03 * math.log(max(3.0, acpl))
    return int(clamp(round5(raw), 600, 2900))


def ceiling_elo_from_trim85(trim85: float, floor_elo: float | None = None) -> int:
    raw = elo_from_acpl(max(0.0, trim85) * 2.45)
    floor = floor_elo if floor_elo is not None else 700
    return int(clamp(round5(max(floor, raw)), 700, 2850))


def maia_blitz_to_otb(maia_elo: float, time_control: str = "standard") -> int:
    if time_control == "blitz":
        return int(clamp(round5(maia_elo - 195.0), 650, 2350))
    if time_control == "rapid":
        return int(clamp(round5(700.0 + 0.78 * (maia_elo - 800.0)), 650, 2150))
    return int(clamp(round5(760.0 + 0.76 * (maia_elo - 800.0)), 650, 2000))


def estimate_map_maia_elo(ll_sum: list[float], n_moves: int) -> tuple[int | None, bool]:
    if n_moves <= 0 or len(ll_sum) != len(ELO_GRID):
        return None, False
    post = [
        ll_sum[i] - 0.5 * ((ELO_GRID[i] - MAIA_PRIOR_MEAN) / MAIA_PRIOR_SIGMA) ** 2
        for i in range(len(ELO_GRID))
    ]
    best_i = int(np.argmax(post))
    est = float(ELO_GRID[best_i])
    if 0 < best_i < len(ELO_GRID) - 1:
        x1, x2, x3 = ELO_GRID[best_i - 1], ELO_GRID[best_i], ELO_GRID[best_i + 1]
        y1, y2, y3 = post[best_i - 1], post[best_i], post[best_i + 1]
        denom = (x1 - x2) * (x1 - x3) * (x2 - x3)
        if abs(denom) > 1e-12:
            a = (x3 * (y2 - y1) + x2 * (y1 - y3) + x1 * (y3 - y2)) / denom
            b = (x3 * x3 * (y1 - y2) + x2 * x2 * (y3 - y1) + x1 * x1 * (y2 - y3)) / denom
            if a < -1e-12:
                est = float(clamp(-b / (2.0 * a), ELO_GRID[0], ELO_GRID[-1]))
    maia_elo = int(round(est))
    return maia_elo, maia_elo >= SATURATION_THRESHOLD


def trim85_mean(values: list[float]) -> float | None:
    valid = sorted(v for v in values if math.isfinite(v) and v >= 0)
    if not valid:
        return None
    keep = max(1, int(math.floor(len(valid) * 0.85))) if len(valid) >= 7 else max(1, int(math.ceil(len(valid) * 0.85)))
    return float(np.mean(valid[:keep]))


def open_readonly(db_path: Path) -> sqlite3.Connection:
    resolved = db_path.resolve()
    if not resolved.exists():
        raise FileNotFoundError(f"SQLite file not found: {resolved}")
    uri = f"file:{pathname2url(str(resolved))}?mode=ro"
    return sqlite3.connect(uri, uri=True)


def get_fide_setting(cur: sqlite3.Cursor, player_id: str) -> dict[str, Any]:
    row = cur.execute("SELECT value FROM settings WHERE key = ?", (f"player_fide:{player_id}",)).fetchone()
    if not row:
        return {}
    try:
        return json.loads(row[0]) or {}
    except Exception:
        return {}


def list_players(con: sqlite3.Connection) -> list[dict[str, Any]]:
    cur = con.cursor()
    rows = cur.execute(
        """
        SELECT p.id, p.name, p.fide_id, p.birth_year, p.federation, p.club,
               CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_followed,
               (SELECT COUNT(*) FROM game_player_links gpl
                  JOIN game_analyses ga ON ga.game_id = gpl.game_id
                 WHERE gpl.player_id = p.id) AS analyzed_games
        FROM players p
        LEFT JOIN follows f ON f.player_id = p.id
        WHERE f.player_id IS NOT NULL
           OR (SELECT COUNT(*) FROM game_player_links gpl WHERE gpl.player_id = p.id) >= 5
        ORDER BY is_followed DESC, analyzed_games DESC, p.name ASC
        LIMIT 80
        """
    ).fetchall()
    out: list[dict[str, Any]] = []
    for pid, name, fid, byear, fed, club, is_fol, n_games in rows:
        fide = get_fide_setting(cur, pid)
        out.append(
            {
                "id": pid,
                "name": name,
                "fideId": fid or fide.get("fideId"),
                "birthYear": byear or fide.get("birthYear"),
                "federation": fed or fide.get("federation"),
                "club": club,
                "followed": bool(is_fol),
                "analyzedGames": int(n_games or 0),
                "fideStandard": fide.get("standard"),
                "fideRapid": fide.get("rapid"),
                "fideBlitz": fide.get("blitz"),
            }
        )
    return out


def resolve_player(con: sqlite3.Connection, query: str) -> tuple[str, str, str | None, int | None, str | None, str | None]:
    cur = con.cursor()
    q = query.strip()
    exact = cur.execute(
        """
        SELECT id, name, fide_id, birth_year, federation, club
        FROM players
        WHERE id = ? OR fide_id = ?
        LIMIT 1
        """,
        (q, q),
    ).fetchone()
    if exact:
        return exact

    q_norm = norm_text(q)
    q_tokens = [t for t in q_norm.split() if len(t) >= 2]
    candidates = cur.execute(
        """
        SELECT p.id, p.name, p.fide_id, p.birth_year, p.federation, p.club,
               CASE WHEN f.player_id IS NOT NULL THEN 1 ELSE 0 END AS is_fol,
               (SELECT COUNT(*) FROM game_player_links gpl WHERE gpl.player_id = p.id) AS g_cnt
        FROM players p
        LEFT JOIN follows f ON f.player_id = p.id
        WHERE p.normalized_name LIKE ? OR lower(p.name) LIKE ?
        ORDER BY is_fol DESC, g_cnt DESC
        LIMIT 40
        """,
        (f"%{q_tokens[0] if q_tokens else q_norm}%", f"%{q_tokens[0] if q_tokens else q_norm}%"),
    ).fetchall()

    best = None
    best_score = -1.0
    for pid, name, fid, byear, fed, club, is_fol, g_cnt in candidates:
        n_norm = norm_text(name)
        hit = sum(1 for t in q_tokens if t in n_norm)
        if hit == 0:
            continue
        score = hit / max(1, len(q_tokens)) * 100.0 + (25.0 if is_fol else 0.0) + min(20.0, g_cnt)
        if score > best_score:
            best_score = score
            best = (pid, name, fid, byear, fed, club)
    if best is None:
        raise ValueError(f"Player not found for query: {query!r}")
    return best


def detect_side(player_name: str, white: str, black: str) -> str | None:
    pt = [t for t in norm_text(player_name).split() if len(t) >= 2]
    wt = set(norm_text(white).split())
    bt = set(norm_text(black).split())
    if not pt:
        return None
    ws = sum(1 for t in pt if t in wt) / min(len(pt), max(1, len(wt)))
    bs = sum(1 for t in pt if t in bt) / min(len(pt), max(1, len(bt)))
    if ws >= 0.5 and ws > bs:
        return "w"
    if bs >= 0.5 and bs > ws:
        return "b"
    return None


def parse_opponent_elo(pgn: str, side: str) -> int | None:
    tag = "BlackElo" if side == "w" else "WhiteElo"
    m = re.search(rf'\[{tag}\s+"(\d{{3,4}})"\]', pgn or "")
    if not m:
        return None
    val = int(m.group(1))
    return val if 400 <= val <= 2900 else None


def board_to_tokens(can_board: str) -> np.ndarray:
    tokens = np.zeros((64, 12), dtype=np.float32)
    for r_idx, rank_str in enumerate(can_board.split("/")):
        row = 7 - r_idx
        f = 0
        for ch in rank_str:
            if "1" <= ch <= "8":
                f += ord(ch) - 48
            else:
                tokens[row * 8 + f, PIECE_CHANNELS.index(ch)] = 1.0
                f += 1
    return tokens


def sf_win_pct_white(cp_white: float) -> float:
    if abs(cp_white) >= 9000:
        return 100.0 if cp_white > 0 else 0.0
    return 50.0 + 50.0 * (2.0 / (1.0 + math.exp(-0.00368208 * cp_white)) - 1.0)


def move_accuracy_from_drop(drop: float) -> float:
    if not math.isfinite(drop):
        return 100.0
    return clamp(103.1668 * math.exp(-0.04354 * max(0.0, drop)) - 3.1669 + 1.0, 0.0, 100.0)


def compute_robust_accuracy85(all_moves: list[dict[str, Any]], side: str) -> float | None:
    """Lichess Accuracy% excluding the worst 15% of win% drops for `side`."""
    valid = [m for m in all_moves if m.get("color") == side and m.get("scoreAfterWhite") is not None]
    if not valid:
        return None
    sorted_valid = sorted(valid, key=lambda m: float(m.get("winPercentDrop") or 0.0))
    keep = max(1, int(math.floor(len(sorted_valid) * 0.85))) if len(sorted_valid) >= 7 else max(1, int(math.ceil(len(sorted_valid) * 0.85)))
    subset = sorted_valid[:keep]

    all_win_pcts = [sf_win_pct_white(float(m.get("scoreBeforeWhite") or 0.0)) for m in all_moves]
    if all_moves and all_moves[-1].get("scoreAfterWhite") is not None:
        all_win_pcts.append(sf_win_pct_white(float(all_moves[-1]["scoreAfterWhite"])))
    ply_to_idx = {m.get("ply"): idx for idx, m in enumerate(all_moves)}
    win_size = max(2, min(8, len(all_moves) // 10))

    weighted_sum = 0.0
    weight_total = 0.0
    inv_acc_sum = 0.0
    for i, m in enumerate(subset):
        acc = move_accuracy_from_drop(float(m.get("winPercentDrop") or 0.0))
        idx = ply_to_idx.get(m.get("ply"), i)
        start = max(0, idx - win_size // 2)
        end = min(len(all_win_pcts), start + win_size)
        window = all_win_pcts[start:end]
        vol = float(np.std(window)) if len(window) >= 2 else 0.5
        weight = clamp(vol, 0.5, 12.0)
        weighted_sum += acc * weight
        weight_total += weight
        inv_acc_sum += 1.0 / max(1.0, acc)

    w_mean = weighted_sum / weight_total if weight_total > 0 else 0.0
    h_mean = len(subset) / max(1e-9, inv_acc_sum)
    return round(clamp((w_mean + h_mean) / 2.0, 0.0, 100.0), 1)


def ensure_maia_model() -> Path:
    cache_path = Path(tempfile.gettempdir()) / "maia3_simplified_cache.onnx"
    if not cache_path.exists() or cache_path.stat().st_size < 40_000_000:
        print("Downloading maia3_simplified.onnx to temp cache...", file=sys.stderr)
        # Constant HTTPS URL from the pinned Maia repository above.
        urllib.request.urlretrieve(MAIA_MODEL_URL, cache_path)  # nosec B310  # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
    return cache_path


def compute_maia_layer(
    games_parsed: list[dict[str, Any]],
    workspace: Path,
) -> dict[str, Any]:
    import onnxruntime as ort

    # Reuse cached humanLens when present; run ONNX only for games missing it.
    games_need_onnx = [g for g in games_parsed if not g.get("cachedHumanLens")]
    before_fens: set[str] = set()
    after_fens: set[str] = set()

    for g in games_need_onnx:
        for m in g["sideMoves"]:
            if (m.get("ply") or 0) >= 7 and m.get("fenBefore"):
                before_fens.add(m["fenBefore"])
                if m.get("fenAfter") and abs(m.get("scoreBeforeWhite") or 0) < 400 and (m.get("winPercentDrop") or 99) <= 8:
                    after_fens.add(m["fenAfter"])

    fen_probs: dict[str, dict[str, np.ndarray]] = {}
    fen_win1600: dict[str, float] = {}

    if before_fens:
        all_fens = list(before_fens | after_fens)
        # Fixed argv, no shell=True.
        proc = subprocess.run(  # nosec B603 B607
            ["node", "--input-type=module", "-e", NODE_ENCODE_SCRIPT],
            input=json.dumps(all_fens).encode("utf-8"),
            capture_output=True,
            cwd=str(workspace),
            check=True,
        )
        fen_data = json.loads(proc.stdout.decode("utf-8"))

        model_path = ensure_maia_model()
        sess = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        n_elos = len(ELO_GRID)

        eval_before = [f for f in before_fens if fen_data.get(f) and len(fen_data[f]["l"]) >= 2]
        if eval_before:
            before_tokens = np.stack([board_to_tokens(fen_data[f]["b"]) for f in eval_before], axis=0)
            for b_start in range(0, len(eval_before), 20):
                b_end = min(len(eval_before), b_start + 20)
                bsz = b_end - b_start
                tok_chunk = np.repeat(before_tokens[b_start:b_end], n_elos, axis=0)
                elo_chunk = np.tile(np.array(ELO_GRID, dtype=np.float32), bsz)
                logits_m, logits_v, _ = sess.run(
                    None, {"tokens": tok_chunk, "elo_self": elo_chunk, "elo_oppo": elo_chunk}
                )
                logits_m = logits_m.reshape(bsz, n_elos, 4352)
                logits_v = logits_v.reshape(bsz, n_elos, 3)
                ev = np.exp(logits_v - logits_v.max(axis=-1, keepdims=True))
                pv = ev / ev.sum(axis=-1, keepdims=True)
                for local_i in range(bsz):
                    fen = eval_before[b_start + local_i]
                    fen_win1600[fen] = float(pv[local_i, 2, 2] + 0.5 * pv[local_i, 2, 1])
                    leg_map = fen_data[fen]["l"]
                    ucis = list(leg_map.keys())
                    idxs = [leg_map[u] for u in ucis]
                    sub = logits_m[local_i][:, idxs]
                    es = np.exp(sub - sub.max(axis=1, keepdims=True))
                    ps = es / es.sum(axis=1, keepdims=True)
                    fen_probs[fen] = {u: ps[:, ui] for ui, u in enumerate(ucis)}

        extra_after = [f for f in after_fens if f not in fen_win1600 and fen_data.get(f) and len(fen_data[f]["l"]) >= 1]
        if extra_after:
            after_tokens = np.stack([board_to_tokens(fen_data[f]["b"]) for f in extra_after], axis=0)
            for b_start in range(0, len(extra_after), 100):
                b_end = min(len(extra_after), b_start + 100)
                _, logits_v, _ = sess.run(
                    None,
                    {
                        "tokens": after_tokens[b_start:b_end],
                        "elo_self": np.full((b_end - b_start,), 1600.0, dtype=np.float32),
                        "elo_oppo": np.full((b_end - b_start,), 1600.0, dtype=np.float32),
                    },
                )
                ev = np.exp(logits_v - logits_v.max(axis=-1, keepdims=True))
                pv = ev / ev.sum(axis=-1, keepdims=True)
                for i, fen in enumerate(extra_after[b_start:b_end]):
                    fen_win1600[fen] = float(pv[i, 2] + 0.5 * pv[i, 1])

    ll_all = [0.0] * len(ELO_GRID)
    ll_ceil = [0.0] * len(ELO_GRID)
    eval_moves_total = 0
    ceil_moves_total = 0
    per_game: list[dict[str, Any]] = []
    highlights: list[dict[str, Any]] = []

    for g in games_parsed:
        cached = g.get("cachedHumanLens")
        side_key = "white" if g["side"] == "w" else "black"
        if cached and cached.get(side_key, {}).get("evaluatedMoves", 0) > 0:
            side_lens = cached[side_key]
            for k in range(len(ELO_GRID)):
                ll_all[k] += float(side_lens["logLikelihoodSum"][k])
                ll_ceil[k] += float(side_lens["ceilingLogLikelihoodSum"][k])
            eval_moves_total += int(side_lens["evaluatedMoves"])
            ceil_moves_total += int(side_lens["ceilingMoves"])
            per_game.append(
                {
                    "gameId": g["id"],
                    "date": g["date"],
                    "opponent": g["opponent"],
                    "outcome": g["outcome"],
                    "maiaBlitzElo": side_lens.get("maiaBlitzElo"),
                    "maiaCeilingBlitzElo": side_lens.get("maiaCeilingBlitzElo"),
                    "otbEquivalentElo": side_lens.get("otbEquivalentElo"),
                    "otbCeilingElo": side_lens.get("otbCeilingElo"),
                    "saturatedTop": bool(side_lens.get("saturatedTop")),
                    "source": "cached",
                }
            )
            for hm in cached.get("moves", []):
                if hm.get("color") == g["side"] and hm.get("tags"):
                    highlights.append(
                        {
                            "gameId": g["id"],
                            "date": g["date"],
                            "event": g["event"],
                            "opponent": g["opponent"],
                            "opponentElo": g["opponentElo"],
                            "outcome": g["outcome"],
                            "moveNumber": hm["moveNumber"],
                            "color": hm["color"],
                            "san": hm["san"],
                            "probAt1200": hm["probAt1200"],
                            "probAt2450": hm["probAt2450"],
                            "maturityRatio": hm["maturityRatio"],
                            "practicalVenom": hm.get("practicalVenom"),
                            "tags": hm["tags"],
                        }
                    )
            continue

        # Fresh ONNX entries for this game
        g_entries = []
        for m in g["sideMoves"]:
            if (m.get("ply") or 0) < 7:
                continue
            d = fen_probs.get(m.get("fenBefore", ""))
            if not d or m["uci"] not in d:
                continue
            p_vec = d[m["uci"]]
            ll_vec = [float(math.log(max(MAIA_LOG_PROB_FLOOR, float(p)))) for p in p_vec]
            p12 = float(p_vec[1])
            p24 = float(p_vec[4])
            ratio = round(p24 / max(MAIA_LOG_PROB_FLOOR, p12), 1)
            drop = float(m.get("winPercentDrop") or 0.0)
            abs_sc = abs(float(m.get("scoreBeforeWhite") or 0.0))

            venom = None
            fen_a = m.get("fenAfter")
            if fen_a in fen_win1600 and m.get("scoreAfterWhite") is not None and abs_sc < 400 and drop <= 8:
                # Maia WDL is always side-to-move; in fenAfter it is always the opponent's turn.
                hw = 100.0 * (1.0 - fen_win1600[fen_a])
                sf_w = sf_win_pct_white(float(m["scoreAfterWhite"]))
                sfw = sf_w if g["side"] == "w" else (100.0 - sf_w)
                venom = round(hw - sfw, 1)

            tags = []
            if drop <= 3.0 and abs_sc < 500 and p24 >= 0.18 and ratio >= 2.2:
                tags.append("mature")
            if drop <= 2.0 and abs_sc < 450 and p12 <= 0.06:
                tags.append("creative")
            if drop <= 6.0 and abs_sc < 400 and venom is not None and venom >= 12.0:
                tags.append("venom")

            g_entries.append((drop, ll_vec))
            if tags:
                highlights.append(
                    {
                        "gameId": g["id"],
                        "date": g["date"],
                        "event": g["event"],
                        "opponent": g["opponent"],
                        "opponentElo": g["opponentElo"],
                        "outcome": g["outcome"],
                        "moveNumber": m["moveNumber"],
                        "color": m["color"],
                        "san": m["san"],
                        "probAt1200": round(p12, 4),
                        "probAt2450": round(p24, 4),
                        "maturityRatio": ratio,
                        "practicalVenom": venom,
                        "tags": tags,
                    }
                )

        if g_entries:
            g_ll_all = [sum(e[1][k] for e in g_entries) for k in range(len(ELO_GRID))]
            g_sorted = sorted(g_entries, key=lambda e: e[0])
            k_keep = max(1, int(math.floor(len(g_sorted) * 0.85))) if len(g_sorted) >= 7 else max(1, int(math.ceil(len(g_sorted) * 0.85)))
            g_ll_ceil = [sum(e[1][k] for e in g_sorted[:k_keep]) for k in range(len(ELO_GRID))]
            for k in range(len(ELO_GRID)):
                ll_all[k] += g_ll_all[k]
                ll_ceil[k] += g_ll_ceil[k]
            eval_moves_total += len(g_entries)
            ceil_moves_total += k_keep
            gm_all, g_sat = estimate_map_maia_elo(g_ll_all, len(g_entries))
            gm_ceil, _ = estimate_map_maia_elo(g_ll_ceil, k_keep)
            per_game.append(
                {
                    "gameId": g["id"],
                    "date": g["date"],
                    "opponent": g["opponent"],
                    "outcome": g["outcome"],
                    "maiaBlitzElo": gm_all,
                    "maiaCeilingBlitzElo": gm_ceil,
                    "otbEquivalentElo": maia_blitz_to_otb(gm_all) if gm_all is not None else None,
                    "otbCeilingElo": maia_blitz_to_otb(gm_ceil) if gm_ceil is not None else None,
                    "saturatedTop": g_sat,
                    "source": "onnx",
                }
            )

    maia_all, sat_top = estimate_map_maia_elo(ll_all, eval_moves_total)
    maia_ceil, _ = estimate_map_maia_elo(ll_ceil, ceil_moves_total)

    highlights.sort(
        key=lambda h: (
            (3.0 if "creative" in h["tags"] else 0.0)
            + (min(8.5, h["maturityRatio"]) if "mature" in h["tags"] else 0.0)
            + ((h["practicalVenom"] or 0.0) * 0.35 if "venom" in h["tags"] else 0.0)
        ),
        reverse=True,
    )

    return {
        "eloGrid": ELO_GRID,
        "evaluatedMoves": eval_moves_total,
        "maiaBlitzElo": maia_all,
        "maiaCeilingBlitzElo": maia_ceil,
        "otbEquivalentElo": maia_blitz_to_otb(maia_all) if maia_all is not None else None,
        "otbCeilingElo": maia_blitz_to_otb(maia_ceil) if maia_ceil is not None else None,
        "maiaGap": (maia_ceil - maia_all) if (maia_all is not None and maia_ceil is not None) else None,
        "saturatedTop": sat_top,
        "perGame": per_game,
        "highlights": highlights[:12],
    }


def compute_cohort_benchmarks(
    con: sqlite3.Connection,
    target_pid: str,
    target_byear: int | None,
) -> dict[str, Any]:
    cur = con.cursor()
    rows = cur.execute(
        """
        SELECT p.id, p.name, p.birth_year
        FROM follows f
        JOIN players p ON p.id = f.player_id
        WHERE p.id != ?
        """,
        (target_pid,),
    ).fetchall()

    peer_trims = []
    peer_adv = []
    for pid, name, byear in rows:
        if target_byear and byear and abs(byear - target_byear) > 2:
            continue
        fide = get_fide_setting(cur, pid)
        rating = fide.get("standard") or fide.get("rapid") or fide.get("blitz")
        if rating is None or rating < 1200 or rating > 1600:
            continue
        gs = cur.execute(
            """
            SELECT g.white, g.black, g.result, ga.analysis_json
            FROM game_player_links gpl
            JOIN games g ON g.id = gpl.game_id
            JOIN game_analyses ga ON ga.game_id = g.id
            WHERE gpl.player_id = ?
            """,
            (pid,),
        ).fetchall()
        if len(gs) < 4:
            continue
        trims = []
        adv_cnt = 0
        valid_g = 0
        for w, b, res, ajson in gs:
            side = detect_side(name, w, b)
            if not side:
                continue
            a = json.loads(ajson)
            moves = a.get("moves", [])
            if len(moves) < 8 or len(moves) > 250:
                continue
            valid_g += 1
            sm = [m for m in moves if m.get("color") == side]
            t = trim85_mean([float(m.get("centipawnLoss") or 0) for m in sm])
            if t is not None:
                trims.append(t)
            max_adv = -9999.0
            for m in moves:
                if (m.get("ply") or 0) >= 8:
                    sc = float(m.get("scoreBeforeWhite") or 0)
                    max_adv = max(max_adv, sc if side == "w" else -sc)
            if max_adv >= 150:
                adv_cnt += 1
        if valid_g >= 4 and trims:
            peer_trims.append(float(np.mean(trims)))
            peer_adv.append(100.0 * adv_cnt / valid_g)

    if not peer_trims:
        return {"peersCount": 0, "avgTrim85Acpl": None, "avgCeilingSfElo": None, "avgAdvantageRate": None}

    avg_trim = float(np.mean(peer_trims))
    return {
        "peersCount": len(peer_trims),
        "avgTrim85Acpl": round(avg_trim, 1),
        "avgCeilingSfElo": ceiling_elo_from_trim85(avg_trim),
        "avgAdvantageRate": round(float(np.mean(peer_adv)), 1),
    }


def analyze_player(
    con: sqlite3.Connection,
    player_query: str,
    workspace: Path,
    skip_maia: bool = False,
) -> dict[str, Any]:
    cur = con.cursor()
    pid, name, fid, byear, fed, club = resolve_player(con, player_query)
    fide = get_fide_setting(cur, pid)
    birth_year = byear or fide.get("birthYear")

    rows = cur.execute(
        """
        SELECT g.id, g.date, g.white, g.black, g.result, g.event, g.round, g.pgn, ga.depth, ga.analysis_json
        FROM game_player_links gpl
        JOIN games g ON g.id = gpl.game_id
        JOIN game_analyses ga ON ga.game_id = g.id
        WHERE gpl.player_id = ?
        ORDER BY g.date ASC, g.imported_at ASC
        """,
        (pid,),
    ).fetchall()

    games_parsed: list[dict[str, Any]] = []
    g_accs, g_rob_accs, g_acpls, g_trims = [], [], [], []
    all_cpls: list[float] = []
    phase_cpls: dict[str, list[float]] = {"opening": [], "middlegame": [], "endgame": []}
    phase_bl: dict[str, int] = {"opening": 0, "middlegame": 0, "endgame": 0}
    bl_ctx: dict[str, int] = {"winning": 0, "equal": 0, "losing": 0}
    blunders_detail: list[dict[str, Any]] = []
    by_event: dict[str, dict[str, Any]] = {}

    wins = draws = losses = 0
    adv150 = conv_wins = let_slip200 = 0
    total_mvs = clean_mvs = total_proph = total_brill = total_sac = 0

    for gid, date, w, b, res, ev, rnd, pgn, depth, ajson in rows:
        side = detect_side(name, w, b)
        if not side:
            continue
        a = json.loads(ajson)
        moves = a.get("moves", [])
        if len(moves) < 8 or len(moves) > 250:
            continue
        is_w = side == "w"
        opp = b if is_w else w
        opp_elo = parse_opponent_elo(pgn, side)
        clean_res = (res or "").strip()
        if "1/2" in clean_res or "½" in clean_res:
            out = "draw"
            draws += 1
        elif (clean_res == "1-0" and is_w) or (clean_res == "0-1" and not is_w):
            out = "win"
            wins += 1
        else:
            out = "loss"
            losses += 1

        acc = float(a["whiteAccuracy"] if is_w else a["blackAccuracy"])
        acpl = float(a["whiteAcpl"] if is_w else a["blackAcpl"])
        bl_cnt = int(a["whiteBlunders"] if is_w else a["blackBlunders"])
        st = (a.get("style") or {}).get("white" if is_w else "black") or {}
        proph = int(st.get("prophylacticMoves") or 0)
        brill = int(st.get("brilliantMoves") or 0)
        sac = int(st.get("sacrifices") or 0)
        total_proph += proph
        total_brill += brill
        total_sac += sac

        side_moves = [m for m in moves if m.get("color") == side]
        cpls = [float(m.get("centipawnLoss") or 0) for m in side_moves]
        trim = trim85_mean(cpls) or 0.0
        g_accs.append(acc)
        rob_acc = compute_robust_accuracy85(moves, side)
        if rob_acc is not None:
            g_rob_accs.append(rob_acc)
        g_acpls.append(acpl)
        g_trims.append(trim)
        all_cpls.extend(cpls)

        max_adv = -9999.0
        for m in moves:
            if (m.get("ply") or 0) >= 8:
                sb = float(m.get("scoreBeforeWhite") or 0)
                max_adv = max(max_adv, sb if is_w else -sb)
                if m.get("scoreAfterWhite") is not None:
                    sa = float(m["scoreAfterWhite"])
                    max_adv = max(max_adv, sa if is_w else -sa)
        if max_adv >= 150:
            adv150 += 1
            if out == "win":
                conv_wins += 1
            if max_adv >= 200 and out in ("loss", "draw"):
                let_slip200 += 1

        for m in side_moves:
            total_mvs += 1
            if m.get("classification") in ("best", "good"):
                clean_mvs += 1
            ph = m.get("phase") or "middlegame"
            if ph not in phase_cpls:
                ph = "middlegame"
            phase_cpls[ph].append(float(m.get("centipawnLoss") or 0))
            if m.get("classification") == "blunder":
                phase_bl[ph] += 1
                sb = float(m.get("scoreBeforeWhite") or 0)
                mover_sb = sb if is_w else -sb
                sa = float(m["scoreAfterWhite"]) if m.get("scoreAfterWhite") is not None else sb
                mover_sa = sa if is_w else -sa
                if mover_sb >= 150:
                    ctx = "winning"
                elif mover_sb >= -120:
                    ctx = "equal"
                else:
                    ctx = "losing"
                bl_ctx[ctx] += 1
                blunders_detail.append(
                    {
                        "date": date,
                        "event": ev,
                        "opponent": opp,
                        "outcome": out,
                        "moveNumber": m.get("moveNumber"),
                        "side": side,
                        "san": m.get("san"),
                        "bestSan": m.get("bestMoveSan"),
                        "phase": ph,
                        "context": ctx,
                        "scoreBefore": round(mover_sb),
                        "scoreAfter": round(mover_sa),
                        "winDrop": round(float(m.get("winPercentDrop") or 0), 1),
                    }
                )

        ev_key = ev or "Unknown event"
        bucket = by_event.setdefault(
            ev_key,
            {"event": ev_key, "games": 0, "wins": 0, "draws": 0, "losses": 0, "accs": [], "acpls": [], "blunders": 0, "prophylactic": 0, "oppElos": []},
        )
        bucket["games"] += 1
        bucket["wins" if out == "win" else "draws" if out == "draw" else "losses"] += 1
        bucket["accs"].append(acc)
        bucket["acpls"].append(acpl)
        bucket["blunders"] += bl_cnt
        bucket["prophylactic"] += proph
        if opp_elo:
            bucket["oppElos"].append(opp_elo)

        games_parsed.append(
            {
                "id": gid,
                "date": date,
                "event": ev,
                "round": rnd,
                "side": side,
                "opponent": opp,
                "opponentElo": opp_elo,
                "outcome": out,
                "plies": len(moves),
                "accuracy": round(acc, 1),
                "acpl": round(acpl, 1),
                "trim85": round(trim, 1),
                "blunders": bl_cnt,
                "prophylactic": proph,
                "maxAdvCp": round(max_adv),
                "sideMoves": side_moves,
                "cachedHumanLens": a.get("humanLens"),
            }
        )

    n_games = wins + draws + losses
    if n_games == 0:
        raise ValueError(f"No valid analyzed games (8..250 plies) found for player: {name}")

    mean_acc = round(float(np.mean(g_accs)), 1)
    mean_acpl = round(float(np.mean(g_acpls)), 1)
    mean_trim = round(float(np.mean(g_trims)), 1)
    sf_base = round(float(np.mean([elo_from_acpl(x) for x in g_acpls])))
    sf_ceil = ceiling_elo_from_trim85(mean_trim, floor_elo=None)

    phases_out = {}
    for ph in ("opening", "middlegame", "endgame"):
        vals = phase_cpls[ph]
        t_val = trim85_mean(vals)
        phases_out[ph] = {
            "moves": len(vals),
            "acpl": round(float(np.mean(vals)), 1) if vals else None,
            "trim85": round(t_val, 1) if t_val is not None else None,
            "medianCpl": round(float(np.median(vals))) if vals else None,
            "blunders": phase_bl[ph],
            "barWidth25Cp": round(clamp((t_val or 0.0) / 25.0 * 165.0, 0.0, 165.0)) if t_val is not None else 0,
        }

    events_out = []
    for e in by_event.values():
        events_out.append(
            {
                "event": e["event"],
                "games": e["games"],
                "wins": e["wins"],
                "draws": e["draws"],
                "losses": e["losses"],
                "avgAccuracy": round(float(np.mean(e["accs"])), 1),
                "avgAcpl": round(float(np.mean(e["acpls"])), 1),
                "blunders": e["blunders"],
                "prophylactic": e["prophylactic"],
                "avgOppElo": round(float(np.mean(e["oppElos"]))) if e["oppElos"] else None,
            }
        )
    events_out.sort(key=lambda x: x["games"], reverse=True)

    # Remove heavy sideMoves before serializing final JSON
    maia_layer = None if skip_maia else compute_maia_layer(games_parsed, workspace)
    cohort = compute_cohort_benchmarks(con, pid, birth_year)

    clean_games = [{k: v for k, v in g.items() if k not in ("sideMoves", "cachedHumanLens")} for g in games_parsed]

    return {
        "player": {
            "id": pid,
            "name": name,
            "fideId": fid or fide.get("fideId"),
            "birthYear": birth_year,
            "federation": fed or fide.get("federation"),
            "club": club,
            "fideStandard": fide.get("standard"),
            "fideRapid": fide.get("rapid"),
            "fideBlitz": fide.get("blitz"),
        },
        "layer1": {
            "analyzedGames": n_games,
            "wins": wins,
            "draws": draws,
            "losses": losses,
            "scorePercent": round(100.0 * (wins + 0.5 * draws) / n_games, 1),
            "meanAccuracy": mean_acc,
            "robustAccuracy85": round(float(np.mean(g_rob_accs)), 1) if g_rob_accs else None,
            "meanAcpl": mean_acpl,
            "trim85Acpl": mean_trim,
            "blunderTaxCp": round(max(0.0, mean_acpl - mean_trim), 1),
            "medianCpl": round(float(np.median(all_cpls))) if all_cpls else 0,
            "totalMoves": total_mvs,
            "cleanMoves": clean_mvs,
            "cleanMoveRate": round(100.0 * clean_mvs / max(1, total_mvs), 1),
            "sfBaseElo": sf_base,
            "sfCeilingElo": sf_ceil,
            "advantagedGames": adv150,
            "advantageRate": round(100.0 * adv150 / n_games, 1),
            "convertedWins": conv_wins,
            "conversionRate": round(100.0 * conv_wins / max(1, adv150), 1) if adv150 else None,
            "letSlipGames": let_slip200,
            "prophylacticMoves": total_proph,
            "brilliantMoves": total_brill,
            "sacrifices": total_sac,
            "phases": phases_out,
            "blunderAnatomy": {
                "total": sum(phase_bl.values()),
                "byPhase": phase_bl,
                "byContext": bl_ctx,
                "detail": blunders_detail,
            },
        },
        "layer2Maia": maia_layer,
        "cohortBenchmark": cohort,
        "events": events_out,
        "games": clean_games,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyze a player from a Rookmark SQLite backup (read-only).")
    parser.add_argument("--db", required=True, help="Path to Rookmark .sqlite backup file")
    parser.add_argument("--list-players", action="store_true", help="List followed and top-analyzed players")
    parser.add_argument("--player", help="Player ID, FIDE ID, or name query")
    parser.add_argument("--workspace", help="Path to Rookmark repository root (for node_modules/chess.js)")
    parser.add_argument("--out", help="Optional path to save output JSON")
    parser.add_argument("--skip-maia", action="store_true", help="Skip Layer 2 Maia-3 ONNX inference")
    args = parser.parse_args()

    default_ws = Path(__file__).resolve().parents[4]
    workspace = Path(args.workspace).resolve() if args.workspace else default_ws

    con = open_readonly(Path(args.db))
    try:
        if args.list_players:
            payload: Any = list_players(con)
        elif args.player:
            payload = analyze_player(con, args.player, workspace, skip_maia=args.skip_maia)
        else:
            parser.error("Provide either --list-players or --player <query>.")
            return 2
    finally:
        con.close()

    serialized = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(serialized, encoding="utf-8")
        print(f"Saved JSON report to {out_path}", file=sys.stderr)
    else:
        print(serialized)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
