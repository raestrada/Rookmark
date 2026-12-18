import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Globe, LoaderCircle, RefreshCw, Square, Trophy } from 'lucide-react'
import { useActivity } from '../contexts/ActivityContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { TournamentPlayer } from '../types'
import { cleanFideId, fetchFideProfile, type PlayerFideProfile } from '../lib/fide'
import {
  detectTournamentTimeControl,
  pickRatingForTimeControl
} from '../engine/swissPairing'
import { fetchChessResultsGamesByFideId, politeChessResultsPause } from '../lib/chessResultsPgns'
import {
  chessResultsTournamentSourceKey,
  chessResultsTournamentSourceUrl,
  fetchChessResultsTournamentExport,
  fetchChessResultsTournamentsByFideId,
  type ChessResultsTournamentSummary
} from '../lib/chessResultsTournaments'
import { isUsableGame } from '../lib/onlineGames'
import { formatDuration, hashString } from '../lib/utils'

interface TournamentDataToolsProps {
  players: TournamentPlayer[]
  tournamentId: string
  tournamentName: string
  hiddenWhenIdle?: boolean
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

interface FideProgress {
  index: number
  total: number
  name: string
  fideId: string
  updated: number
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

const PLAYER_TOURNAMENT_SYNC_KEY = 'rookmark.playerTournamentSync.v1'

interface PlayerTournamentSyncState {
  key: string
  fideIds: string[]
  names: Record<string, string>
  searched: string[]
  candidates: ChessResultsTournamentSummary[]
  imported: string[]
  status: 'searching' | 'ready' | 'importing'
  updatedAt: string
}

function readPlayerTournamentSync(): PlayerTournamentSyncState | null {
  try {
    const raw = window.localStorage.getItem(PLAYER_TOURNAMENT_SYNC_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PlayerTournamentSyncState
    if (!parsed?.key || !Array.isArray(parsed.fideIds) || !Array.isArray(parsed.candidates)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writePlayerTournamentSync(state: PlayerTournamentSyncState): void {
  try {
    window.localStorage.setItem(PLAYER_TOURNAMENT_SYNC_KEY, JSON.stringify(state))
  } catch {
    // A full localStorage must not stop the sync.
  }
}

function clearPlayerTournamentSync(): void {
  try {
    window.localStorage.removeItem(PLAYER_TOURNAMENT_SYNC_KEY)
  } catch {
    // Ignore storage errors.
  }
}

export function TournamentDataTools({
  players,
  tournamentId,
  tournamentName,
  hiddenWhenIdle = false
}: TournamentDataToolsProps) {
  const { db, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const isEs = locale.startsWith('es')
  const [pgnBusy, setPgnBusy] = useState(false)
  const [tournamentBusy, setTournamentBusy] = useState(false)
  const [fideBusy, setFideBusy] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [pgnProgress, setPgnProgress] = useState<PgnProgress | null>(null)
  const [tournamentProgress, setTournamentProgress] = useState<TournamentProgress | null>(null)
  const [fideProgress, setFideProgress] = useState<FideProgress | null>(null)
  const [pendingSync, setPendingSync] = useState<PlayerTournamentSyncState | null>(null)
  const pgnAbortRef = useRef<AbortController | null>(null)
  const tournamentAbortRef = useRef<AbortController | null>(null)
  const fideAbortRef = useRef<AbortController | null>(null)

  const eligible = useMemo(() => {
    const byFide = new Map<string, { player: TournamentPlayer; fideId: string }>()
    for (const player of players) {
      const fideId = cleanFideId(player.fideId ?? '')
      if (!fideId || byFide.has(fideId)) continue
      byFide.set(fideId, { player, fideId })
    }
    return [...byFide.values()]
  }, [players])

  const eligibleKey = useMemo(
    () => hashString(eligible.map((entry) => entry.fideId).sort().join('|')),
    [eligible]
  )

  useEffect(() => {
    const stored = readPlayerTournamentSync()
    if (!stored || stored.key !== eligibleKey || !stored.fideIds.length) {
      setPendingSync(null)
      return
    }
    const searched = new Set(stored.searched)
    const imported = new Set(stored.imported)
    const hasWork =
      stored.searched.length < stored.fideIds.length ||
      stored.candidates.some((candidate) => !imported.has(candidate.tnr))
    if (!hasWork) {
      clearPlayerTournamentSync()
      setPendingSync(null)
      return
    }
    setPendingSync(stored)
  }, [eligibleKey])

  const busy = pgnBusy || tournamentBusy || fideBusy
  const pgnElapsed = pgnProgress ? Math.max(0, (Date.now() - pgnProgress.startedAt) / 1000) : 0
  const tournamentElapsed = tournamentProgress
    ? Math.max(0, (Date.now() - tournamentProgress.startedAt) / 1000)
    : 0
  const fideElapsed = fideProgress ? Math.max(0, (Date.now() - fideProgress.startedAt) / 1000) : 0
  const fidePercent = fideProgress
    ? Math.min(100, Math.round((fideProgress.index / Math.max(1, fideProgress.total)) * 100))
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

  const syncFideInfo = async () => {
    if (busy || !players.length) return
    const confirmed = await confirm({
      title: isEs ? 'Actualizar FIDE y edad' : 'Update FIDE & age',
      message: eligible.length
        ? isEs
          ? `Se consultará la ficha FIDE de ${eligible.length} jugadores del torneo y se recalculará la edad de todos los jugadores con año de nacimiento conocido. Puede tardar unos segundos.`
          : `FIDE profiles for ${eligible.length} tournament players will be fetched and every player with a known birth year will have their age recalculated. This may take a few seconds.`
        : isEs
          ? 'No hay jugadores con FIDE ID. Solo se recalculará la edad con los años de nacimiento ya guardados.'
          : 'No players have a FIDE ID. Only ages will be recalculated from stored birth years.',
      confirmLabel: isEs ? 'Continuar' : 'Continue',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel'
    })
    if (!confirmed) return

    const controller = new AbortController()
    fideAbortRef.current = controller
    setFideBusy(true)
    const actId = 'tournament-data-fide'
    beginActivity(actId, {
      label: isEs ? 'Actualizando FIDE y edad' : 'Updating FIDE & age',
      detail: `0/${eligible.length}`,
      percent: 0,
      onCancel: () => controller.abort()
    })
    const startedAt = Date.now()
    setFideProgress({
      index: 0,
      total: eligible.length,
      name: '',
      fideId: '',
      updated: 0,
      failed: 0,
      startedAt
    })
    const timeControl = detectTournamentTimeControl(tournamentName)
    const updates: Array<{
      playerId: string
      profile: PlayerFideProfile
      ratingForEvent: number | null
    }> = []
    let updated = 0
    let failed = 0

    try {
      const batchSize = 4
      for (let start = 0; start < eligible.length; start += batchSize) {
        if (controller.signal.aborted) break
        const chunk = eligible.slice(start, start + batchSize)
        updateActivity(actId, {
          detail: `${Math.min(eligible.length, start + 1)}/${eligible.length} · ${chunk[0]?.player.name ?? ''}`,
          percent: Math.round((start / Math.max(1, eligible.length)) * 100)
        })
        setFideProgress((current) =>
          current
            ? {
                ...current,
                index: Math.min(eligible.length, start + 1),
                name: chunk[0]?.player.name ?? '',
                fideId: chunk[0]?.fideId ?? ''
              }
            : current
        )
        const results = await Promise.all(
          chunk.map(async ({ player, fideId }) => {
            const existing = db.getPlayerFideProfile(player.id)
            if (existing?.manual && existing.fideId === fideId) {
              return {
                update: {
                  playerId: player.id,
                  profile: existing,
                  ratingForEvent: pickRatingForTimeControl(existing, timeControl)
                },
                failed: false
              }
            }
            try {
              const profile = await fetchFideProfile(fideId, controller.signal)
              return {
                update: {
                  playerId: player.id,
                  profile,
                  ratingForEvent: pickRatingForTimeControl(profile, timeControl)
                },
                failed: false
              }
            } catch (reason) {
              if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') {
                return null
              }
              if (existing && existing.fideId === fideId) {
                return {
                  update: {
                    playerId: player.id,
                    profile: existing,
                    ratingForEvent: pickRatingForTimeControl(existing, timeControl)
                  },
                  failed: true
                }
              }
              return { update: null, failed: true }
            }
          })
        )
        for (const result of results) {
          if (!result) continue
          if (result.update) updates.push(result.update)
          if (result.failed) failed += 1
          else if (result.update) updated += 1
        }
        const processed = Math.min(eligible.length, start + chunk.length)
        setFideProgress((current) =>
          current
            ? {
                ...current,
                index: processed,
                name: chunk[chunk.length - 1]?.player.name ?? current.name,
                fideId: chunk[chunk.length - 1]?.fideId ?? current.fideId,
                updated,
                failed
              }
            : current
        )
        updateActivity(actId, {
          detail: `${processed}/${eligible.length} · ${updated} ${isEs ? 'ok' : 'ok'} · ${failed} ${isEs ? 'fallos' : 'failed'}`,
          percent: Math.round((processed / Math.max(1, eligible.length)) * 100)
        })
        if (processed < eligible.length) await pause(120)
      }

      if (updates.length) {
        await db.applyTournamentFideUpdates(tournamentId, updates)
      } else {
        await db.refreshTournamentAgesAndPersist(tournamentId)
      }
      refresh()
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Actualización FIDE detenida: ${updated} actualizados, ${failed} con error. Edad recalculada.`
            : `FIDE update stopped: ${updated} updated, ${failed} failed. Ages recalculated.`,
          'info'
        )
      } else if (!eligible.length) {
        showToast(
          isEs
            ? 'Edad recalculada con los años de nacimiento guardados.'
            : 'Age recalculated from stored birth years.',
          'success'
        )
      } else {
        showToast(
          isEs
            ? `FIDE y edad actualizados: ${updated} ${updated === 1 ? 'jugador' : 'jugadores'}${failed ? `, ${failed} con error` : ''}.`
            : `FIDE and age updated: ${updated} ${updated === 1 ? 'player' : 'players'}${failed ? `, ${failed} failed` : ''}.`,
          failed ? 'info' : 'success'
        )
      }
    } catch (reason) {
      if ((reason as Error)?.name !== 'AbortError') {
        showToast(reason instanceof Error ? reason.message : String(reason), 'error')
      }
    } finally {
      endActivity(actId)
      fideAbortRef.current = null
      setFideProgress(null)
      setFideBusy(false)
    }
  }

  const syncPgns = async () => {
    if (busy || !eligible.length) return
    const confirmed = await confirm({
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
    const actId = 'tournament-data-pgns'
    beginActivity(actId, {
      label: isEs ? 'Chess-Results: PGNs del torneo' : 'Chess-Results: Tournament PGNs',
      detail: `0/${eligible.length}`,
      percent: 0,
      onCancel: () => controller.abort()
    })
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
        updateActivity(actId, {
          detail: `${index + 1}/${eligible.length} · ${player.name}`,
          percent: Math.round(((index + 1) / Math.max(1, eligible.length)) * 100)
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
      endActivity(actId)
      pgnAbortRef.current = null
      setPgnProgress(null)
      setPgnBusy(false)
    }
  }

  const syncTournaments = async (resumeFromStorage = false) => {
    if (busy || !eligible.length) return
    const stored = readPlayerTournamentSync()
    const matching = stored?.key === eligibleKey ? stored : null

    if (!resumeFromStorage) {
      const confirmed = await confirm({
        title: matching
          ? isEs
            ? 'Continuar búsqueda pendiente'
            : 'Resume pending search'
          : isEs
            ? 'Traer torneos de jugadores'
            : 'Fetch player tournaments',
        message: matching
          ? isEs
            ? `Hay una búsqueda pendiente: ${matching.searched.length}/${matching.fideIds.length} jugadores revisados, ${matching.candidates.length} torneos encontrados y ${matching.imported.length} importados.`
            : `A pending search exists: ${matching.searched.length}/${matching.fideIds.length} players checked, ${matching.candidates.length} tournaments found and ${matching.imported.length} imported.`
          : isEs
            ? `Se buscarán todos los torneos publicados en Chess-Results para ${eligible.length} jugadores y se importarán los que falten. Puede tardar varios minutos; puedes detenerlo y continuar después.`
            : `All tournaments published on Chess-Results for ${eligible.length} players will be searched and any missing ones imported. This can take several minutes; you can stop and resume later.`,
        confirmLabel: isEs ? 'Continuar' : 'Continue',
        cancelLabel: isEs ? 'Cancelar' : 'Cancel'
      })
      if (!confirmed) return
    }

    const controller = new AbortController()
    tournamentAbortRef.current = controller
    setTournamentBusy(true)
    const actId = 'tournament-data-events'
    beginActivity(actId, {
      label: isEs ? 'Chess-Results: Torneos de jugadores' : 'Chess-Results: Player tournaments',
      percent: 0,
      onCancel: () => controller.abort()
    })
    const startedAt = Date.now()
    const existing = existingTournamentTnrs(db)
    const searched = new Set(matching?.searched ?? [])
    const imported = new Set(matching?.imported ?? [])
    const candidates = new Map<string, ChessResultsTournamentSummary>()
    for (const candidate of matching?.candidates ?? []) {
      if (!existing.has(candidate.tnr) && !imported.has(candidate.tnr)) {
        candidates.set(candidate.tnr, candidate)
      }
    }
    const names = Object.fromEntries(eligible.map((entry) => [entry.fideId, entry.player.name]))
    let status: PlayerTournamentSyncState['status'] = matching?.status ?? 'searching'
    let failedSearch = 0
    let failed = 0

    const saveState = (nextStatus: PlayerTournamentSyncState['status']) => {
      status = nextStatus
      writePlayerTournamentSync({
        key: eligibleKey,
        fideIds: eligible.map((entry) => entry.fideId),
        names,
        searched: [...searched],
        candidates: [...candidates.values()],
        imported: [...imported],
        status: nextStatus,
        updatedAt: new Date().toISOString()
      })
    }

    const reportSearch = (label: string) => {
      const idx = Math.min(searched.size + 1, eligible.length)
      updateActivity(actId, {
        detail: `${idx}/${eligible.length} · ${candidates.size} ${isEs ? 'encontrados' : 'found'}`,
        percent: Math.round((searched.size / Math.max(1, eligible.length)) * 100)
      })
      setTournamentProgress({
        phase: 'searching',
        index: idx,
        total: eligible.length,
        label,
        found: candidates.size,
        imported: imported.size,
        failed: failedSearch + failed,
        startedAt
      })
    }

    try {
      const remaining = eligible.filter((entry) => !searched.has(entry.fideId))
      const searchWorker = async () => {
        while (!controller.signal.aborted) {
          const item = remaining.shift()
          if (!item) return
          const { player, fideId } = item
          reportSearch(player.name)
          try {
            const found = await fetchChessResultsTournamentsByFideId(
              fideId,
              controller.signal
            )
            for (const tournament of found) {
              if (
                existing.has(tournament.tnr) ||
                imported.has(tournament.tnr) ||
                candidates.has(tournament.tnr)
              ) {
                continue
              }
              candidates.set(tournament.tnr, tournament)
            }
          } catch (reason) {
            if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') return
            failedSearch += 1
          }
          searched.add(fideId)
          saveState('searching')
          reportSearch(player.name)
          // Three parallel workers at this interval stay within the proxy's
          // Chess-Results rate limit.
          await pause(1500)
        }
      }
      await Promise.all([searchWorker(), searchWorker(), searchWorker()])

      if (controller.signal.aborted) {
        saveState('searching')
        setPendingSync(readPlayerTournamentSync())
        showToast(
          isEs
            ? `Búsqueda detenida. ${searched.size}/${eligible.length} jugadores revisados y ${candidates.size} torneos encontrados. Puedes continuar después.`
            : `Search stopped. ${searched.size}/${eligible.length} players checked and ${candidates.size} tournaments found. You can resume later.`,
          'info'
        )
        return
      }

      const mustConfirmImport = status !== 'importing'
      saveState('ready')

      const queue = [...candidates.values()]
        .filter((candidate) => !existing.has(candidate.tnr) && !imported.has(candidate.tnr))
        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      if (!queue.length) {
        clearPlayerTournamentSync()
        setPendingSync(null)
        showToast(
          isEs
            ? `No hay torneos nuevos para esos ${eligible.length} jugadores.`
            : `No new tournaments for those ${eligible.length} players.`,
          'info'
        )
        return
      }

      if (mustConfirmImport) {
        const importAll = await confirm({
          title: isEs ? 'Importar torneos encontrados' : 'Import found tournaments',
          message: isEs
            ? `Se encontraron ${queue.length} torneos nuevos para los jugadores del torneo.`
            : `${queue.length} new tournaments were found for the tournament players.`,
          confirmLabel: isEs ? `Importar todos (${queue.length})` : `Import all (${queue.length})`,
          cancelLabel: isEs ? 'Cancelar' : 'Cancel'
        })
        if (!importAll) {
          saveState('ready')
          setPendingSync(readPlayerTournamentSync())
          showToast(
            isEs
              ? `Importación cancelada. ${queue.length} torneos nuevos quedaron pendientes; puedes continuar después.`
              : `Import cancelled. ${queue.length} new tournaments are pending; you can resume later.`,
            'info'
          )
          return
        }
      }

      saveState('importing')
      const { parseSpreadsheetBuffer } = await import('../lib/spreadsheet')
      for (let index = 0; index < queue.length; index += 1) {
        if (controller.signal.aborted) break
        const candidate = queue[index]
        updateActivity(actId, {
          detail: `${index + 1}/${queue.length} · ${candidate.name}`,
          percent: Math.round(((index + 1) / Math.max(1, queue.length)) * 100)
        })
        setTournamentProgress({
          phase: 'importing',
          index: index + 1,
          total: queue.length,
          label: candidate.name,
          found: queue.length,
          imported: imported.size,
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
          imported.add(candidate.tnr)
          existing.add(candidate.tnr)
        } catch (reason) {
          if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') break
          failed += 1
        }
        saveState('importing')
        setTournamentProgress((current) =>
          current ? { ...current, imported: imported.size, failed, phase: 'waiting' } : current
        )
        if (index < queue.length - 1 && !controller.signal.aborted) await pause(400)
      }

      if (controller.signal.aborted) {
        saveState('importing')
        setPendingSync(readPlayerTournamentSync())
      } else {
        clearPlayerTournamentSync()
        setPendingSync(null)
      }
      await db.autoLinkGames()
      refresh()
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Importación detenida: ${imported.size} torneos importados${failed ? `, ${failed} fallidos` : ''}. Puedes continuar después.`
            : `Import stopped: ${imported.size} tournaments imported${failed ? `, ${failed} failed` : ''}. You can resume later.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? `${imported.size} ${imported.size === 1 ? 'torneo importado' : 'torneos importados'}${failed ? ` · ${failed} fallidos` : ''}.`
            : `${imported.size} ${imported.size === 1 ? 'tournament imported' : 'tournaments imported'}${failed ? ` · ${failed} failed` : ''}.`,
          failed ? 'info' : 'success'
        )
      }
    } finally {
      endActivity(actId)
      tournamentAbortRef.current = null
      setTournamentProgress(null)
      setTournamentBusy(false)
    }
  }

  const discardPendingSync = () => {
    clearPlayerTournamentSync()
    setPendingSync(null)
    showToast(
      isEs ? 'Búsqueda pendiente descartada.' : 'Pending search discarded.',
      'info'
    )
  }

  if (!players.length || (hiddenWhenIdle && !busy)) return null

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
    <details
      className="tournament-data-tools"
      open={toolsOpen || busy || Boolean(pendingSync)}
      onToggle={(event) => setToolsOpen(event.currentTarget.open)}
    >
      <summary className="tournament-data-tools__summary">
        <span className="tournament-data-tools__summary-left">
          <Globe size={15} />
          <strong>{isEs ? 'Completar datos de jugadores (FIDE, edad, PGNs y torneos)' : 'Complete player data (FIDE, age, PGNs & events)'}</strong>
          <span className="soft-badge">{eligible.length} FIDE</span>
          {pendingSync ? (
            <span className="ai-badge ai-badge--warn">
              {isEs ? 'Pendiente' : 'Pending'}
            </span>
          ) : null}
        </span>
        <ChevronDown size={16} className="tournament-data-tools__chevron" />
      </summary>

      <div className="tournament-data-tools__body">
        <div className="tournament-data-tools__head">
          <div>
            <p>
              {isEs
                ? 'Actualiza la ficha FIDE y la edad de todos los jugadores del torneo, y trae desde Chess-Results los PGNs publicados y los torneos que falten.'
                : 'Refresh FIDE profiles and ages for every tournament player, and fetch published PGNs and missing tournaments from Chess-Results.'}
            </p>
            {!eligible.length ? (
              <small className="tournament-data-tools__meta">
                {isEs
                  ? 'No hay FIDE ID; la edad se puede recalcular con los años de nacimiento guardados.'
                  : 'No FIDE IDs; age can still be recalculated from stored birth years.'}
              </small>
            ) : null}
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={syncFideInfo}
              disabled={busy || !players.length}
              title={
                isEs
                  ? 'Consultar la ficha FIDE de todos los jugadores del torneo y recalcular sus edades'
                  : 'Fetch FIDE profiles for every tournament player and recalculate their ages'
              }
            >
              {fideBusy ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
              {isEs ? 'Actualizar FIDE y edad' : 'Update FIDE & age'}
            </button>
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
              onClick={() => syncTournaments(false)}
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

        {pendingSync && !tournamentBusy ? (
          <div className="inline-alert inline-alert--warning sync-resume-banner">
            <Trophy size={18} />
            <span className="sync-resume-banner__text">
              {isEs
                ? `Búsqueda pendiente: ${pendingSync.searched.length}/${pendingSync.fideIds.length} jugadores revisados · ${pendingSync.candidates.length} torneos encontrados · ${pendingSync.imported.length} importados.`
                : `Pending search: ${pendingSync.searched.length}/${pendingSync.fideIds.length} players checked · ${pendingSync.candidates.length} tournaments found · ${pendingSync.imported.length} imported.`}
            </span>
            <div className="sync-resume-banner__actions">
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => syncTournaments(true)}
                disabled={busy}
              >
                {isEs ? 'Continuar' : 'Resume'}
              </button>
              <button
                type="button"
                className="button button--ghost button--sm"
                onClick={discardPendingSync}
                disabled={busy}
              >
                {isEs ? 'Descartar' : 'Discard'}
              </button>
            </div>
          </div>
        ) : null}

        {fideProgress ? (
          <div className="async-progress-panel" role="status" aria-live="polite">
            <div className="async-progress-panel__head">
              <strong>
                {fideProgress.total
                  ? `${fideProgress.index}/${fideProgress.total} · ${fideProgress.name || (isEs ? 'Recalculando edades…' : 'Recalculating ages…')}`
                  : isEs
                    ? 'Recalculando edades…'
                    : 'Recalculating ages…'}
              </strong>
              <span>{fidePercent}%</span>
            </div>
            <div className="async-progress-bar">
              <div
                className="async-progress-bar__fill"
                style={{ width: `${Math.max(3, fidePercent)}%` }}
              />
            </div>
            <div className="fide-progress__meta">
              <span>
                {fideProgress.fideId ? `FIDE ${fideProgress.fideId}` : isEs ? 'Edad del torneo' : 'Tournament age'}
              </span>
              <span>
                {fideProgress.updated} {isEs ? 'actualizados' : 'updated'}
                {fideProgress.failed ? ` · ${fideProgress.failed} ${isEs ? 'con error' : 'failed'}` : ''}
              </span>
              <span>{formatDuration(fideElapsed)}</span>
              <button
                type="button"
                className="button button--outline button--xs"
                onClick={() => fideAbortRef.current?.abort()}
              >
                <Square size={12} /> {isEs ? 'Detener' : 'Stop'}
              </button>
            </div>
          </div>
        ) : null}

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
      </div>
    </details>
  )
}
