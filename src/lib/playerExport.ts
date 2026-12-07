import type { FollowedPlayer, Game, PlayerClub } from '../types'
import type { PlayerCoachingProfile } from '../engine/playerProfile'
import { formatStrengthTrend } from '../engine/strengthModel'
import { isTournamentUnstarted, type TournamentHistoryPoint } from '../engine/tournamentProfile'
import { formatDate, formatNumber } from './utils'
import type { CombinedEloEstimate, PlayerFideProfile } from './fide'

export interface PlayerProfileExportInput {
  player: FollowedPlayer
  fide: PlayerFideProfile | null
  clubs: PlayerClub[]
  tournaments: TournamentHistoryPoint[]
  profile: PlayerCoachingProfile
  combinedElo: CombinedEloEstimate
  locale: string
  isEs: boolean
  generatedAt?: Date
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
}

function downloadBlob(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function fileDate(date = new Date()): string {
  return date.toISOString().slice(0, 10)
}

function pct(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 10) / 10}%`
}

function num(value: number | null): string {
  return value === null ? '—' : String(Math.round(value))
}

function meter(label: string, value: number | null): string {
  const safe = Math.max(0, Math.min(100, value ?? 0))
  return `<div class="meter">
    <div class="meter__top"><span>${esc(label)}</span><strong>${value !== null ? `${Math.round(value)}/100` : '—'}</strong></div>
    <div class="meter__track"><span style="width:${safe}%"></span></div>
  </div>`
}

function repertoireRows(rows: PlayerCoachingProfile['repertoireWhite'], limit = 8): string {
  return rows
    .slice(0, limit)
    .map(
      (row) => `<tr>
        <td><strong>${esc(row.eco ?? '—')}</strong></td>
        <td>${esc(row.name)}</td>
        <td>${row.games}</td>
        <td>${pct(row.scorePercent)}</td>
        <td>${row.avgAccuracy !== null ? `${Math.round(row.avgAccuracy * 10) / 10}%` : '—'}</td>
      </tr>`
    )
    .join('')
}

function tournamentStatus(tournament: TournamentHistoryPoint, isEs: boolean): string {
  if (isTournamentUnstarted(tournament)) return isEs ? 'Lista inicial' : 'Not started'
  if (tournament.isFinal) return isEs ? 'Finalizado' : 'Finished'
  return isEs ? 'En curso' : 'In progress'
}

export function buildPlayerProfileHtml(input: PlayerProfileExportInput): string {
  const { player, fide, clubs, tournaments, profile, combinedElo, locale, isEs } = input
  const generatedAt = input.generatedAt ?? new Date()
  const birthYear = fide?.birthYear ?? player.birthYear ?? null
  const age = birthYear ? generatedAt.getFullYear() - birthYear : null
  const currentClub = clubs[0]?.club ?? player.club ?? null
  const sideRecord = profile.overall
  const trendLabel = formatStrengthTrend(combinedElo.trendEloPerYear, combinedElo.trendDirection, isEs)

  const fideRows = [
    [isEs ? 'Clásico' : 'Standard', fide?.standard ?? null],
    [isEs ? 'Rápido' : 'Rapid', fide?.rapid ?? null],
    [isEs ? 'Blitz' : 'Blitz', fide?.blitz ?? null]
  ]
    .map(
      ([label, value]) =>
        `<tr><th>${esc(label)}</th><td><strong>${value ?? '—'}</strong></td></tr>`
    )
    .join('')

  const clubRows = clubs
    .map(
      (club, index) => `<tr>
        <td>${esc(club.club)}${index === 0 ? ` <span class="badge">${isEs ? 'Actual' : 'Current'}</span>` : ''}</td>
        <td>${esc(formatDate(club.lastTournamentDate, locale))}</td>
        <td>${club.observations}</td>
      </tr>`
    )
    .join('')

  const tournamentRows = tournaments
    .map(
      (tournament) => `<tr>
        <td>${esc(tournament.name)}</td>
        <td>${esc(formatDate(tournament.dateText, locale))}</td>
        <td>${esc(tournamentStatus(tournament, isEs))}</td>
        <td>${isTournamentUnstarted(tournament) ? '—' : tournament.rank ?? '—'}</td>
        <td>${tournament.points !== null ? formatNumber(tournament.points, locale) : '—'}</td>
        <td>${tournament.performance !== null ? formatNumber(tournament.performance, locale) : '—'}</td>
        <td>${tournament.playersCount}</td>
      </tr>`
    )
    .join('')

  const recentGames = profile.games
    .slice(0, 20)
    .map(
      (summary) => `<tr>
        <td>${esc(formatDate(summary.game.date, locale))}</td>
        <td>${esc(summary.game.event ?? '—')}</td>
        <td>${esc(summary.game.white)}<br /><small>vs ${esc(summary.game.black)}</small></td>
        <td><strong>${esc(summary.game.result)}</strong>${
          summary.side ? ` <small>(${summary.side === 'w' ? (isEs ? 'Blancas' : 'White') : isEs ? 'Negras' : 'Black'})</small>` : ''
        }</td>
        <td>${summary.analyzed ? `${pct(summary.accuracy)}` : '—'}</td>
        <td>${summary.analyzed ? `${num(summary.acpl)}` : '—'}</td>
      </tr>`
    )
    .join('')

  const titleBadge = player.title ? `<span class="badge badge--accent">${esc(player.title)}</span>` : ''
  const federation = fide?.federation ?? player.federation ?? '—'
  const updatedDate = fide?.updatedAt ? formatDate(fide.updatedAt.slice(0, 10), locale) : '—'
  const archetypeName = profile.archetype
    ? isEs
      ? profile.archetype.nameEs
      : profile.archetype.nameEn
    : null

  const body = `
  <header class="hero">
    <div class="hero__kicker">ROOKMARK · ${isEs ? 'PERFIL DE JUGADOR' : 'PLAYER PROFILE'}</div>
    <h1>${esc(player.name)}</h1>
    <div class="hero__meta">
      ${titleBadge}
      <span class="badge">${esc(federation)}</span>
      ${fide?.fideId || player.fideId ? `<span class="badge">FIDE ${esc(fide?.fideId ?? player.fideId)}</span>` : ''}
      ${age !== null ? `<span class="badge">${age} ${isEs ? 'años' : 'years'}</span>` : ''}
      ${currentClub ? `<span class="badge">${esc(currentClub)}</span>` : ''}
    </div>
  </header>

  <section class="stat-grid">
    <div class="stat"><span>${isEs ? 'FIDE Clásico' : 'FIDE Standard'}</span><strong>${fide?.standard ?? '—'}</strong><small>RPD ${fide?.rapid ?? '—'} · BLZ ${fide?.blitz ?? '—'}</small></div>
    <div class="stat"><span>${isEs ? 'Fuerza estimada' : 'Estimated strength'}</span><strong>${combinedElo.elo ?? profile.estimatedElo ?? '—'}${combinedElo.sigma != null ? ` <small>±${combinedElo.sigma}</small>` : ''}</strong><small>${trendLabel ? `${esc(trendLabel)} · ` : ''}${combinedElo.source ? esc(combinedElo.source) : '—'}</small></div>
    <div class="stat"><span>${isEs ? 'Torneos' : 'Tournaments'}</span><strong>${tournaments.length}</strong><small>${isEs ? 'en la base local' : 'in the local database'}</small></div>
    <div class="stat"><span>${isEs ? 'Partidas PGN' : 'PGN games'}</span><strong>${profile.totalGames}</strong><small>${profile.analyzedGames} ${isEs ? 'analizadas' : 'analyzed'}</small></div>
    <div class="stat"><span>${isEs ? 'Score' : 'Score'}</span><strong>${pct(sideRecord.scorePercent)}</strong><small>${sideRecord.wins}-${sideRecord.draws}-${sideRecord.losses}</small></div>
    <div class="stat"><span>${isEs ? 'Precisión' : 'Accuracy'}</span><strong>${sideRecord.avgAccuracy !== null ? `${Math.round(sideRecord.avgAccuracy * 10) / 10}%` : '—'}</strong><small>ACPL ${sideRecord.avgAcpl !== null ? Math.round(sideRecord.avgAcpl) : '—'}</small></div>
  </section>

  <div class="grid-2">
    <section class="card">
      <h2>${isEs ? 'Datos FIDE' : 'FIDE data'}</h2>
      <table class="table table--kv">
        <tbody>
          ${fideRows}
          <tr><th>${isEs ? 'Federación' : 'Federation'}</th><td>${esc(federation)}</td></tr>
          <tr><th>${isEs ? 'Título' : 'Title'}</th><td>${esc(player.title ?? '—')}</td></tr>
          <tr><th>${isEs ? 'Nacimiento' : 'Birth year'}</th><td>${birthYear ?? '—'}</td></tr>
          <tr><th>${isEs ? 'Actualizado' : 'Updated'}</th><td>${esc(updatedDate)}</td></tr>
        </tbody>
      </table>
    </section>

    <section class="card">
      <h2>${isEs ? 'Perfil de juego' : 'Playing profile'}</h2>
      ${archetypeName ? `<p class="lead">${esc(archetypeName)}${profile.archetype?.reference ? ` · <small>${esc(profile.archetype.reference)}</small>` : ''}</p>` : ''}
      ${meter(isEs ? 'Táctica' : 'Tactics', profile.style.tactical)}
      ${meter(isEs ? 'Estrategia' : 'Strategy', profile.style.positional)}
      ${meter(isEs ? 'Agresividad' : 'Aggressiveness', profile.style.aggressiveness)}
      ${meter(isEs ? 'Profilaxis' : 'Prophylaxis', profile.style.prophylaxis)}
      ${meter(isEs ? 'Finales' : 'Endgames', profile.style.endgame)}
    </section>
  </div>

  ${
    clubs.length
      ? `<section class="card">
    <h2>${isEs ? 'Clubes' : 'Clubs'}</h2>
    <table class="table">
      <thead><tr><th>${isEs ? 'Club' : 'Club'}</th><th>${isEs ? 'Última vez' : 'Last seen'}</th><th>${isEs ? 'Torneos' : 'Events'}</th></tr></thead>
      <tbody>${clubRows}</tbody>
    </table>
  </section>`
      : ''
  }

  ${
    tournaments.length
      ? `<section class="card">
    <h2>${isEs ? 'Torneos' : 'Tournaments'}</h2>
    <table class="table">
      <thead><tr><th>${isEs ? 'Torneo' : 'Tournament'}</th><th>${isEs ? 'Fecha' : 'Date'}</th><th>${isEs ? 'Estado' : 'Status'}</th><th>${isEs ? 'Puesto' : 'Rank'}</th><th>${isEs ? 'Puntos' : 'Points'}</th><th>Performance</th><th>${isEs ? 'Jugadores' : 'Players'}</th></tr></thead>
      <tbody>${tournamentRows}</tbody>
    </table>
  </section>`
      : ''
  }

  <div class="grid-2">
    <section class="card">
      <h2>${isEs ? 'Repertorio con Blancas' : 'Repertoire as White'}</h2>
      ${
        profile.repertoireWhite.length
          ? `<table class="table"><thead><tr><th>ECO</th><th>${isEs ? 'Apertura' : 'Opening'}</th><th>P</th><th>Score</th><th>${isEs ? 'Prec.' : 'Acc.'}</th></tr></thead><tbody>${repertoireRows(profile.repertoireWhite)}</tbody></table>`
          : `<p class="muted">${isEs ? 'Sin aperturas registradas.' : 'No openings recorded.'}</p>`
      }
    </section>
    <section class="card">
      <h2>${isEs ? 'Defensas con Negras' : 'Defenses as Black'}</h2>
      ${
        profile.repertoireBlack.length
          ? `<table class="table"><thead><tr><th>ECO</th><th>${isEs ? 'Apertura' : 'Opening'}</th><th>P</th><th>Score</th><th>${isEs ? 'Prec.' : 'Acc.'}</th></tr></thead><tbody>${repertoireRows(profile.repertoireBlack)}</tbody></table>`
          : `<p class="muted">${isEs ? 'Sin defensas registradas.' : 'No defenses recorded.'}</p>`
      }
    </section>
  </div>

  ${
    profile.games.length
      ? `<section class="card">
    <h2>${isEs ? 'Partidas recientes' : 'Recent games'}</h2>
    <table class="table">
      <thead><tr><th>${isEs ? 'Fecha' : 'Date'}</th><th>${isEs ? 'Evento' : 'Event'}</th><th>${isEs ? 'Partida' : 'Game'}</th><th>${isEs ? 'Resultado' : 'Result'}</th><th>${isEs ? 'Prec.' : 'Acc.'}</th><th>ACPL</th></tr></thead>
      <tbody>${recentGames}</tbody>
    </table>
  </section>`
      : ''
  }

  <footer class="foot">
    ${isEs ? 'Generado por Rookmark' : 'Generated by Rookmark'} · ${esc(generatedAt.toLocaleString(locale))} · ${isEs ? 'datos locales, sin servidor' : 'local data, no server'}
  </footer>`

  return `<!doctype html>
<html lang="${isEs ? 'es' : 'en'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(player.name)} · Rookmark</title>
<style>
  :root { --bg:#f4efe3; --surface:#fffdf7; --surface-soft:#f7f2e7; --ink:#172a24; --muted:#6b7772; --line:#dcd5c5; --accent:#ed795d; --accent-strong:#d85e43; --forest:#112a24; --success:#2e7d5b; }
  * { box-sizing: border-box; }
  body { margin:0; padding:30px 18px; background:var(--bg); color:var(--ink); font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; line-height:1.5; }
  .wrap { max-width:1040px; margin:0 auto; display:flex; flex-direction:column; gap:16px; }
  .hero { padding:24px 26px; border-radius:18px; background:var(--forest); color:#f7f1e2; }
  .hero__kicker { font-size:11px; letter-spacing:.12em; opacity:.75; font-weight:700; }
  .hero h1 { margin:6px 0 10px; font-size:30px; line-height:1.15; }
  .hero__meta { display:flex; flex-wrap:wrap; gap:6px; }
  .badge { display:inline-flex; align-items:center; padding:3px 8px; border-radius:999px; background:rgba(247,241,226,.12); color:#f7f1e2; font-size:11px; font-weight:700; }
  .badge--accent { background:var(--accent); color:#23130f; }
  .stat-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; }
  .stat { padding:14px 16px; border-radius:12px; background:var(--surface); border:1px solid var(--line); display:flex; flex-direction:column; gap:2px; }
  .stat span { font-size:10.5px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); font-weight:700; }
  .stat strong { font-size:22px; line-height:1.15; }
  .stat small { color:var(--muted); font-size:11px; }
  .grid-2 { display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:14px; }
  .card { padding:18px 20px; border-radius:14px; background:var(--surface); border:1px solid var(--line); }
  .card h2 { margin:0 0 10px; font-size:16px; }
  .lead { margin:0 0 12px; font-size:14px; }
  .table { width:100%; border-collapse:collapse; font-size:12.5px; }
  .table th, .table td { padding:7px 8px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
  .table thead th, .table--kv th { font-size:10.5px; text-transform:uppercase; color:var(--muted); letter-spacing:.04em; }
  .table--kv th { width:42%; }
  .table tbody tr:last-child td, .table tbody tr:last-child th { border-bottom:none; }
  .meter { margin:9px 0; }
  .meter__top { display:flex; justify-content:space-between; gap:10px; font-size:12px; margin-bottom:4px; }
  .meter__top span { color:var(--muted); font-weight:600; }
  .meter__track { height:6px; border-radius:999px; background:var(--surface-soft); overflow:hidden; }
  .meter__track span { display:block; height:100%; border-radius:999px; background:var(--accent); }
  .muted { color:var(--muted); font-size:12.5px; }
  .foot { text-align:center; color:var(--muted); font-size:11.5px; padding:6px 0 12px; }
</style>
</head>
<body>
  <div class="wrap">${body}</div>
</body>
</html>`
}

export function downloadPlayerProfileHtml(input: PlayerProfileExportInput): void {
  const html = buildPlayerProfileHtml(input)
  downloadBlob(
    `rookmark-perfil-${slug(input.player.name)}-${fileDate()}.html`,
    html,
    'text/html;charset=utf-8'
  )
}

export function buildPgnBundle(games: Game[]): string {
  return games
    .map((game) => game.pgn.trim())
    .filter(Boolean)
    .join('\n\n')
}

export function downloadPlayerPgns(games: Game[], playerName: string, scopeLabel?: string): void {
  const pgn = buildPgnBundle(games)
  if (!pgn) return
  const suffix = scopeLabel ? `-${slug(scopeLabel)}` : ''
  downloadBlob(
    `rookmark-pgns-${slug(playerName)}${suffix}-${fileDate()}.pgn`,
    `${pgn}\n`,
    'application/x-chess-pgn;charset=utf-8'
  )
}
