import { useMemo, useRef, useState } from 'react'
import { AlertCircle, Globe, LoaderCircle, Square, Trophy } from 'lucide-react'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { TournamentPlayer } from '../types'
import { cleanFideId } from '../lib/fide'
import { fetchChessResultsGamesByFideId, politeChessResultsPause } from '../lib/chessResultsPgns'
import {
  chessResultsTournamentSourceKey,
  chessResultsTournamentSourceUrl,
  fetchChessResultsTournamentExport,
  fetchChessResultsTournamentsByFideId,
  type ChessResultsTournamentSummary
} from '../lib/chessResultsTournaments'
import { isUsableGame } from '../lib/onlineGames'
import { formatDuration } from '../lib/utils'
import { Modal } from './Modal'

interface TournamentDataToolsProps {
  players: TournamentPlayer[]
}

type PgnPhase = 'fetching' | 'saving' | 'pausing'

interface PgnProgress {
  index: number
  total: number
  name: string
  fideId: string
  phase: PgnPhase
  gamesDone: number
  gamesTotal: number
  added: number
  duplicates: number
  repeated: number
  failed: number
  startedAt: number
}

type TournamentPhase = 'searching' | 'importing' | 'waiting'

interface TournamentProgress {
  phase: TournamentPhase
  index: number
  total: number
  label: string
  found: number
  imported: number
  failed: number
  startedAt: number
}

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

function existingTournamentTnrs(db: ReturnType<typeof useDatabase>['db']): Set<string> {
  const ids = new Set<string>()
  for (const tournament of db.listTournaments()) {
    const match =
      tournament.sourceKey?.match(/chess-results-tnr-(\d+)/i) ??
      tournament.sourceUrl?.match(/tnr(\d+)\.aspx/i)
    if (match) ids.add(match[1])
  }
  return ids
}

export function TournamentDataTools({ players }: TournamentDataToolsProps) {
  const { db, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const isEs = locale.startsWith('es')
  const [pgnBusy, setPgnBusy] = useState(false)
  const [tournamentBusy, setTournamentBusy] = useState(false)
  const [pgnProgress, setPgnProgress] = useState<PgnProgress | null>(null)
  const [tournamentProgress, setTournamentProgress] = useState<TournamentProgress | null>(null)
  const [confirmPrompt, setConfirmPrompt] = useState<{
    title: string
    message: string
    confirmLabel: string
    cancelLabel: string
  } | null>(null)
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null)
  const pgnAbortRef = useRef<AbortController | null>(null)
  const tournamentAbortRef = useRef<AbortController | null>(null)

  const askConfirm = (prompt: {
    title: string
    message: string
    confirmLabel: string
    cancelLabel: string
  }) =>
    new Promise<boolean>((resolve) => {
      confirmResolverRef.current = resolve
      setConfirmPrompt(prompt)
    })

  const resolveConfirm = (confirmed: boolean) => {
    const resolve = confirmResolverRef.current
    confirmResolverRef.current = null
    setConfirmPrompt(null)
    resolve?.(confirmed)
  }

  const eligible = useMemo(() => {
    const byFide = new Map<string, { player: TournamentPlayer; fideId: string }>()
    for (const player of players) {
      const fideId = cleanFideId(player.fideId ?? '')
      if (!fideId || byFide.has(fideId)) continue
      byFide.set(fideId, { player, fideId })
    }
    return [...byFide.values()]
  }, [players])

  const busy = pgnBusy || tournamentBusy
  const pgnElapsed = pgnProgress ? Math.max(0, (Date.now() - pgnProgress.startedAt) / 1000) : 0
  const tournamentElapsed = tournamentProgress
    ? Math.max(0, (Date.now() - tournamentProgress.startedAt) / 1000)
    : 0

  const pgnPercent = pgnProgress
    ? Math.min(
        100,
        Math.round(
          ((pgnProgress.index - 1 +
            (pgnProgress.gamesTotal > 0
              ? Math.min(1, pgnProgress.gamesDone / pgnProgress.gamesTotal)
              : pgnProgress.phase === 'pausing'
                ? 1
                : 0.35)) /
            Math.max(1, pgnProgress.total)) *
            100
        )
      )
    : 0

  const tournamentPercent = tournamentProgress
    ? Math.min(
        100,
        Math.round(
          ((tournamentProgress.index -
            (tournamentProgress.phase === 'searching' ? 1 : 0) +
            (tournamentProgress.phase === 'searching' ? 0 : 1)) /
            Math.max(1, tournamentProgress.total)) *
            100
        )
      )
    : 0

  const syncPgns = async () => {
    if (busy || !eligible.length) return
    const confirmed = await askConfirm({
      title: isEs ? 'Traer PGNs del torneo' : 'Fetch tournament PGNs',
      message: isEs
        ? `Se consultarán ${eligible.length} jugadores con FIDE ID en Chess-Results y se importarán todos los PGNs disponibles. Puede tardar varios minutos.`
        : `Chess-Results will be queried for ${eligible.length} players with a FIDE ID and every available PGN will be imported. This can take several minutes.`,
      confirmLabel: isEs ? 'Continuar' : 'Continue',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel'
    })
    if (!confirmed) return

    const controller = new AbortController()
    pgnAbortRef.current = controller
    setPgnBusy(true)
    let added = 0
    let duplicates = 0
    let repeated = 0
    let failed = 0
    const startedAt = Date.now()

    try {
      for (let index = 0; index < eligible.length; index += 1) {
        if (controller.signal.aborted) break
        const { player, fideId } = eligible[index]
        setPgnProgress({
          index: index + 1,
          total: eligible.length,
          name: player.name,
          fideId,
          phase: 'fetching',
          gamesDone: 0,
          gamesTotal: 0,
          added,
          duplicates,
          repeated,
          failed,
          startedAt
        })

        try {
          const { games, errors } = await fetchChessResultsGamesByFideId(fideId, controller.signal)
          setPgnProgress((current) =>
            current
              ? { ...current, phase: 'saving', gamesTotal: games.length, gamesDone: 0 }
              : current
          )
          let playerAdded = 0
          let playerDuplicates = 0
          let playerRepeated = 0
          let playerFailed = errors.length

          if (games.length) {
            await db.batch(async () => {
              const seen = new Set<string>()
              let processed = 0
              for (const parsed of games) {
                if (controller.signal.aborted) break
                processed += 1
                if (!isUsableGame(parsed)) {
                  playerFailed += 1
                } else {
                  const saved = await db.saveGame(parsed)
                  await db.linkGameToPlayer(saved.id, player.id)
                  if (saved.duplicate) {
                    if (seen.has(saved.id)) playerRepeated += 1
                    else playerDuplicates += 1
                  } else {
                    playerAdded += 1
                  }
                  seen.add(saved.id)
                }
                if (processed % 4 === 0 || processed === games.length) {
                  setPgnProgress((current) =>
                    current
                      ? {
                          ...current,
                          gamesDone: processed,
                          added: added + playerAdded,
                          duplicates: duplicates + playerDuplicates,
                          repeated: repeated + playerRepeated,
                          failed: failed + playerFailed
                        }
                      : current
                  )
                }
              }
            })
          }

          added += playerAdded
          duplicates += playerDuplicates
          repeated += playerRepeated
          failed += playerFailed
        } catch (reason) {
          if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') break
          failed += 1
        }

        setPgnProgress((current) =>
          current
            ? {
                ...current,
                phase: 'pausing',
                gamesDone: current.gamesTotal,
                added,
                duplicates,
                repeated,
                failed
              }
            : current
        )
        if (index < eligible.length - 1) {
          // Chess-Results publishes one PGN export per player; keep the proxy
          // below its request limit.
          await politeChessResultsPause()
        }
      }

      await db.autoLinkGames()
      refresh()
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Búsqueda de PGNs cancelada: +${added} nuevas, ${duplicates} ya existían.`
            : `PGN search cancelled: +${added} new, ${duplicates} already saved.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? `PGNs de ${eligible.length} jugadores: +${added} nuevas${duplicates ? `, ${duplicates} ya existían` : ''}${repeated ? `, ${repeated} repetidas en el origen` : ''}${failed ? `, ${failed} avisos` : ''}.`
            : `PGNs for ${eligible.length} players: +${added} new${duplicates ? `, ${duplicates} already saved` : ''}${repeated ? `, ${repeated} repeated at source` : ''}${failed ? `, ${failed} warnings` : ''}.`,
          failed ? 'info' : 'success'
        )
      }
    } finally {
      pgnAbortRef.current = null
      setPgnProgress(null)
      setPgnBusy(false)
    }
  }

  const syncTournaments = async () => {
    if (busy || !eligible.length) return
    const confirmed = await askConfirm({
      title: isEs ? 'Traer torneos de jugadores' : 'Fetch player tournaments',
      message: isEs
        ? `Se buscarán todos los torneos publicados en Chess-Results para ${eligible.length} jugadores y se importarán los que falten. Puede tardar varios minutos.`
        : `All tournaments published on Chess-Results for ${eligible.length} players will be searched and any missing ones imported. This can take several minutes.`,
      confirmLabel: isEs ? 'Continuar' : 'Continue',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel'
    })
    if (!confirmed) return

    const controller = new AbortController()
    tournamentAbortRef.current = controller
    setTournamentBusy(true)
    const startedAt = Date.now()
    const existing = existingTournamentTnrs(db)
    const candidates = new Map<string, ChessResultsTournamentSummary>()
    let failedSearch = 0
    let imported = 0
    let failed = 0

    try {
      for (let index = 0; index < eligible.length; index += 1) {
        if (controller.signal.aborted) break
        const { player, fideId } = eligible[index]
        setTournamentProgress({
          phase: 'searching',
          index: index + 1,
          total: eligible.length,
          label: player.name,
          found: candidates.size,
          imported,
          failed,
          startedAt
        })
        try {
          const found = await fetchChessResultsTournamentsByFideId(fideId, controller.signal)
          for (const tournament of found) {
            if (existing.has(tournament.tnr) || candidates.has(tournament.tnr)) continue
            candidates.set(tournament.tnr, tournament)
          }
        } catch (reason) {
          if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') break
          failedSearch += 1
        }
        setTournamentProgress((current) =>
          current ? { ...current, found: candidates.size, failed: failedSearch } : current
        )
        if (index < eligible.length - 1) await pause(300)
      }

      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Búsqueda de torneos cancelada. ${candidates.size} torneos nuevos encontrados.`
            : `Tournament search cancelled. ${candidates.size} new tournaments found.`,
          'info'
        )
        return
      }

      const queue = [...candidates.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      if (!queue.length) {
        showToast(
          isEs
            ? `No hay torneos nuevos para esos ${eligible.length} jugadores.`
            : `No new tournaments for those ${eligible.length} players.`,
          'info'
        )
        return
      }

      const importAll = await askConfirm({
        title: isEs ? 'Importar torneos encontrados' : 'Import found tournaments',
        message: isEs
          ? `Se encontraron ${queue.length} torneos nuevos para los jugadores del torneo.`
          : `${queue.length} new tournaments were found for the tournament players.`,
        confirmLabel: isEs ? `Importar todos (${queue.length})` : `Import all (${queue.length})`,
        cancelLabel: isEs ? 'Cancelar' : 'Cancel'
      })
      if (!importAll) {
        showToast(
          isEs
            ? `Importación cancelada. ${queue.length} torneos nuevos quedaron sin importar.`
            : `Import cancelled. ${queue.length} new tournaments were left unsaved.`,
          'info'
        )
        return
      }

      const { parseSpreadsheetBuffer } = await import('../lib/spreadsheet')
      for (let index = 0; index < queue.length; index += 1) {
        if (controller.signal.aborted) break
        const candidate = queue[index]
        setTournamentProgress({
          phase: 'importing',
          index: index + 1,
          total: queue.length,
          label: candidate.name,
          found: queue.length,
          imported,
          failed,
          startedAt
        })
        try {
          const buffer = await fetchChessResultsTournamentExport(candidate.tnr, controller.signal)
          const parsed = parseSpreadsheetBuffer(buffer, {
            name: candidate.name,
            dateText: candidate.date ?? undefined
          })
          await db.importTournament(parsed, {
            name: parsed.detectedName?.trim() || candidate.name,
            sourceUrl: parsed.sourceUrl ?? chessResultsTournamentSourceUrl(candidate.tnr),
            dateText: parsed.dateText ?? candidate.date ?? undefined,
            filename: `chess-results-tnr-${candidate.tnr}.xlsx`,
            sourceKey: parsed.sourceKey ?? chessResultsTournamentSourceKey(candidate.tnr),
            round: parsed.round,
            totalRounds: parsed.totalRounds ?? candidate.rounds,
            isFinal: parsed.isFinal,
            lastSourceUpdate: parsed.lastSourceUpdate,
            snapshotType: parsed.snapshotType
          })
          imported += 1
        } catch (reason) {
          if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') break
          failed += 1
        }
        setTournamentProgress((current) =>
          current ? { ...current, imported, failed, phase: 'waiting' } : current
        )
        if (index < queue.length - 1) await pause(600)
      }

      await db.autoLinkGames()
      refresh()
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Importación de torneos cancelada: ${imported} importados${failed ? `, ${failed} fallidos` : ''}.`
            : `Tournament import cancelled: ${imported} imported${failed ? `, ${failed} failed` : ''}.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? `${imported} ${imported === 1 ? 'torneo importado' : 'torneos importados'}${failed ? ` · ${failed} fallidos` : ''}.`
            : `${imported} ${imported === 1 ? 'tournament imported' : 'tournaments imported'}${failed ? ` · ${failed} failed` : ''}.`,
          failed ? 'info' : 'success'
        )
      }
    } finally {
      tournamentAbortRef.current = null
      setTournamentProgress(null)
      setTournamentBusy(false)
    }
  }

  if (!players.length) return null

  const pgnStageLabel = pgnProgress
    ? pgnProgress.phase === 'fetching'
      ? isEs
        ? 'Descargando PGNs…'
        : 'Downloading PGNs…'
      : pgnProgress.phase === 'saving'
        ? isEs
          ? `Guardando partidas (${pgnProgress.gamesDone}/${pgnProgress.gamesTotal})…`
          : `Saving games (${pgnProgress.gamesDone}/${pgnProgress.gamesTotal})…`
        : isEs
          ? 'Siguiente jugador…'
          : 'Next player…'
    : ''

  const tournamentStageLabel = tournamentProgress
    ? tournamentProgress.phase === 'searching'
      ? isEs
        ? 'Buscando torneos en Chess-Results…'
        : 'Searching tournaments on Chess-Results…'
      : tournamentProgress.phase === 'importing'
        ? isEs
          ? 'Descargando y guardando torneo…'
          : 'Downloading and saving tournament…'
        : isEs
          ? 'Siguiente torneo…'
          : 'Next tournament…'
    : ''

  return (
    <section className="tournament-data-tools">
      <div className="tournament-data-tools__head">
        <div>
          <span className="kicker">
            <Globe size={13} /> Chess-Results
          </span>
          <h2>{isEs ? 'Completar datos de los jugadores' : 'Complete player data'}</h2>
          <p>
            {isEs
              ? 'Trae desde Chess-Results los PGNs publicados de todos los jugadores del torneo y los torneos que faltan para completar sus estadísticas.'
              : 'Fetch every published PGN for the tournament players and any missing tournaments from Chess-Results to complete their statistics.'}
          </p>
          <small className="tournament-data-tools__meta">
            {eligible.length
              ? isEs
                ? `${eligible.length} jugadores con FIDE ID disponibles.`
                : `${eligible.length} players with a FIDE ID available.`
              : isEs
                ? 'Este torneo no tiene jugadores con FIDE ID.'
                : 'This tournament has no players with a FIDE ID.'}
          </small>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={syncPgns}
            disabled={busy || !eligible.length}
            title={
              isEs
                ? 'Descargar todos los PGNs publicados en Chess-Results para cada jugador con FIDE ID'
                : 'Download every PGN published on Chess-Results for each player with a FIDE ID'
            }
          >
            {pgnBusy ? <LoaderCircle size={15} className="spin" /> : <Globe size={15} />}
            {isEs ? 'Traer PGNs del torneo' : 'Fetch tournament PGNs'}
          </button>
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={syncTournaments}
            disabled={busy || !eligible.length}
            title={
              isEs
                ? 'Buscar e importar todos los torneos publicados de cada jugador para completar estadísticas'
                : 'Find and import every published tournament for each player to complete statistics'
            }
          >
            {tournamentBusy ? <LoaderCircle size={15} className="spin" /> : <Trophy size={15} />}
            {isEs ? 'Traer torneos de jugadores' : 'Fetch player tournaments'}
          </button>
        </div>
      </div>

      {pgnProgress ? (
        <div className="async-progress-panel" role="status" aria-live="polite">
          <div className="async-progress-panel__head">
            <strong>
              {pgnProgress.index}/{pgnProgress.total} · {pgnProgress.name} · FIDE {pgnProgress.fideId}
            </strong>
            <span>{pgnPercent}%</span>
          </div>
          <div className="async-progress-bar">
            <div className="async-progress-bar__fill" style={{ width: `${Math.max(3, pgnPercent)}%` }} />
          </div>
          <div className="fide-progress__meta">
            <span>{pgnStageLabel}</span>
            <span>
              +{pgnProgress.added} {isEs ? 'nuevas' : 'new'} · {pgnProgress.duplicates}{' '}
              {isEs ? 'ya existían' : 'already saved'}
              {pgnProgress.failed ? ` · ${pgnProgress.failed} ${isEs ? 'avisos' : 'warnings'}` : ''}
            </span>
            <span>{formatDuration(pgnElapsed)}</span>
            <button
              type="button"
              className="button button--outline button--xs"
              onClick={() => pgnAbortRef.current?.abort()}
            >
              <Square size={12} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          </div>
        </div>
      ) : null}

      {tournamentProgress ? (
        <div className="async-progress-panel" role="status" aria-live="polite">
          <div className="async-progress-panel__head">
            <strong>
              {tournamentProgress.index}/{tournamentProgress.total} · {tournamentProgress.label}
            </strong>
            <span>{tournamentPercent}%</span>
          </div>
          <div className="async-progress-bar">
            <div
              className="async-progress-bar__fill"
              style={{ width: `${Math.max(3, tournamentPercent)}%` }}
            />
          </div>
          <div className="fide-progress__meta">
            <span>{tournamentStageLabel}</span>
            <span>
              {tournamentProgress.found} {isEs ? 'encontrados' : 'found'} · {tournamentProgress.imported}{' '}
              {isEs ? 'importados' : 'imported'}
              {tournamentProgress.failed ? ` · ${tournamentProgress.failed} ${isEs ? 'fallidos' : 'failed'}` : ''}
            </span>
            <span>{formatDuration(tournamentElapsed)}</span>
            <button
              type="button"
              className="button button--outline button--xs"
              onClick={() => tournamentAbortRef.current?.abort()}
            >
              <Square size={12} /> {isEs ? 'Detener' : 'Stop'}
            </button>
          </div>
        </div>
      ) : null}

      <Modal
        open={Boolean(confirmPrompt)}
        title={confirmPrompt?.title ?? ''}
        onClose={() => resolveConfirm(false)}
        closeLabel={isEs ? 'Cancelar' : 'Cancel'}
        footer={
          <>
            <button type="button" className="button button--ghost" onClick={() => resolveConfirm(false)}>
              {confirmPrompt?.cancelLabel ?? (isEs ? 'Cancelar' : 'Cancel')}
            </button>
            <button type="button" className="button button--primary" onClick={() => resolveConfirm(true)}>
              {confirmPrompt?.confirmLabel ?? (isEs ? 'Continuar' : 'Continue')}
            </button>
          </>
        }
      >
        <div className="inline-alert inline-alert--warning">
          <AlertCircle size={18} />
          <span>{confirmPrompt?.message}</span>
        </div>
      </Modal>
    </section>
  )
}
