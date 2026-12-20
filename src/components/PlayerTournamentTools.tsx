import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, RefreshCw, Search, Square, Trophy } from 'lucide-react'
import { useActivity } from '../contexts/ActivityContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'
import type { Tournament } from '../types'
import {
  chessResultsTournamentSourceKey,
  chessResultsTournamentSourceUrl,
  fetchChessResultsTournamentExport,
  fetchChessResultsTournamentsByFideId
} from '../lib/chessResultsTournaments'
import { updateTournamentFromChessResults } from '../lib/tournamentUpdates'

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

interface PlayerTournamentToolsProps {
  player: { id: string; name: string }
  fideId: string | null
  tournamentCount: number
  isEs: boolean
  onRequestFideId: () => void
}

interface SyncProgress {
  label: string
  detail: string
  percent: number
}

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

export function PlayerTournamentTools({
  player,
  fideId,
  tournamentCount,
  isEs,
  onRequestFideId
}: PlayerTournamentToolsProps) {
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const { beginActivity, updateActivity, endActivity } = useActivity()
  const [busy, setBusy] = useState<'search' | 'update' | null>(null)
  const [progress, setProgress] = useState<SyncProgress | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const stop = () => abortRef.current?.abort()

  const handleSearchNew = async () => {
    if (busy) return
    if (!fideId) {
      onRequestFideId()
      showToast(
        isEs
          ? 'Agrega un ID FIDE al jugador para buscar sus torneos en Chess-Results.'
          : 'Add a FIDE ID to this player to search their tournaments on Chess-Results.',
        'info'
      )
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    const actId = `player-tournament-search-${player.id}`
    setBusy('search')
    setProgress({
      label: isEs ? 'Buscando torneos en Chess-Results…' : 'Searching tournaments on Chess-Results…',
      detail: `${player.name} · FIDE ${fideId}`,
      percent: 10
    })
    beginActivity(actId, {
      label: isEs ? 'Buscando torneos del jugador' : 'Searching player tournaments',
      detail: `${player.name} · FIDE ${fideId}`,
      percent: 10,
      onCancel: stop
    })
    try {
      const found = await fetchChessResultsTournamentsByFideId(fideId, controller.signal)
      if (controller.signal.aborted) {
        showToast(
          isEs ? 'Búsqueda de torneos cancelada.' : 'Tournament search cancelled.',
          'info'
        )
        return
      }
      const existing = existingTournamentTnrs(db)
      const candidates = found
        .filter((candidate) => !existing.has(candidate.tnr))
        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      if (!candidates.length) {
        showToast(
          isEs
            ? 'No hay torneos nuevos para este jugador en Chess-Results.'
            : 'No new tournaments for this player on Chess-Results.',
          'info'
        )
        return
      }
      const ok = await confirm({
        title: isEs ? 'Nuevos torneos encontrados' : 'New tournaments found',
        message: isEs
          ? `Se encontraron ${candidates.length} torneos nuevos para ${player.name}. ¿Importarlos todos? Puede tardar varios minutos.`
          : `${candidates.length} new tournaments were found for ${player.name}. Import them all? This can take several minutes.`,
        confirmLabel: isEs ? `Importar (${candidates.length})` : `Import (${candidates.length})`,
        cancelLabel: isEs ? 'Cancelar' : 'Cancel'
      })
      if (!ok) {
        showToast(isEs ? 'Importación cancelada.' : 'Import cancelled.', 'info')
        return
      }

      const { parseSpreadsheetBuffer } = await import('../lib/spreadsheet')
      let imported = 0
      let failed = 0
      for (let index = 0; index < candidates.length; index += 1) {
        if (controller.signal.aborted) break
        const candidate = candidates[index]
        const percent = Math.round(((index + 1) / Math.max(1, candidates.length)) * 100)
        const label = `${index + 1}/${candidates.length} · ${candidate.name}`
        setProgress({ label, detail: candidate.date ?? candidate.tnr, percent })
        updateActivity(actId, {
          detail: `${label}${candidate.date ? ` (${candidate.date})` : ''}`,
          percent
        })
        try {
          const buffer = await fetchChessResultsTournamentExport(
            candidate.tnr,
            controller.signal
          )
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
          if (controller.signal.aborted) break
          failed += 1
          console.error(reason)
        }
        if (index < candidates.length - 1 && !controller.signal.aborted) await pause(400)
      }
      if (imported > 0) await db.autoLinkGames()
      refresh()
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Importación detenida: ${imported} torneos importados${failed ? `, ${failed} con problemas` : ''}.`
            : `Import stopped: ${imported} tournaments imported${failed ? `, ${failed} with issues` : ''}.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? `${imported} ${imported === 1 ? 'torneo importado' : 'torneos importados'}${failed ? ` · ${failed} con problemas` : ''}.`
            : `${imported} ${imported === 1 ? 'tournament imported' : 'tournaments imported'}${failed ? ` · ${failed} with issues` : ''}.`,
          failed ? 'info' : 'success'
        )
      }
    } catch (reason) {
      if (controller.signal.aborted || (reason as Error)?.name === 'AbortError') {
        showToast(
          isEs ? 'Búsqueda de torneos cancelada.' : 'Tournament search cancelled.',
          'info'
        )
      } else {
        console.error(reason)
        showToast(
          isEs
            ? 'No se pudieron buscar torneos en Chess-Results. Inténtalo de nuevo en unos segundos.'
            : 'Could not search tournaments on Chess-Results. Try again in a few seconds.',
          'error'
        )
      }
    } finally {
      endActivity(actId)
      abortRef.current = null
      setBusy(null)
      setProgress(null)
    }
  }

  const handleUpdateAll = async () => {
    if (busy) return
    const history = db.getPlayerTournamentHistory(player.id)
    const targets = history
      .map((entry) => db.getTournament(entry.id))
      .filter((tournament): tournament is Tournament => Boolean(tournament && !tournament.isDemo))
    if (!targets.length) {
      showToast(
        isEs
          ? 'Este jugador no tiene torneos importados que actualizar.'
          : 'This player has no imported tournaments to update.',
        'info'
      )
      return
    }
    const ok = await confirm({
      title: isEs ? 'Actualizar torneos del jugador' : 'Update player tournaments',
      message: isEs
        ? `¿Actualizar ${targets.length} torneos de ${player.name} y descargar las rondas y pareos publicados en Chess-Results? Puede tardar varios minutos.`
        : `Update ${targets.length} tournaments for ${player.name} and download published rounds and pairings from Chess-Results? This can take several minutes.`,
      confirmLabel: isEs ? `Actualizar (${targets.length})` : `Update (${targets.length})`,
      cancelLabel: isEs ? 'Cancelar' : 'Cancel'
    })
    if (!ok) return

    const controller = new AbortController()
    abortRef.current = controller
    const actId = `player-tournament-update-${player.id}`
    setBusy('update')
    setProgress({
      label: isEs ? `Actualizando torneos de ${player.name}…` : `Updating ${player.name}’s tournaments…`,
      detail: `0/${targets.length}`,
      percent: 0
    })
    beginActivity(actId, {
      label: isEs ? 'Actualizando torneos del jugador' : 'Updating player tournaments',
      detail: `0/${targets.length}`,
      percent: 0,
      onCancel: stop
    })
    let processed = 0
    let snapshots = 0
    let pairings = 0
    let failures = 0
    try {
      for (let index = 0; index < targets.length; index += 1) {
        if (controller.signal.aborted) break
        const target = targets[index]
        setProgress({
          label: `${index + 1}/${targets.length} · ${target.name}`,
          detail: isEs ? 'Descargando rondas y pareos…' : 'Downloading rounds and pairings…',
          percent: Math.round((index / Math.max(1, targets.length)) * 100)
        })
        updateActivity(actId, {
          detail: `${index + 1}/${targets.length} · ${target.name}`,
          percent: Math.round((index / Math.max(1, targets.length)) * 100)
        })
        try {
          const result = await updateTournamentFromChessResults(db, target, {
            signal: controller.signal,
            onProgress: (event) => {
              const fraction = event.totalRounds
                ? Math.min(1, event.round / event.totalRounds)
                : 0.5
              const percent = Math.round(((index + fraction) / Math.max(1, targets.length)) * 100)
              setProgress({
                label: `${index + 1}/${targets.length} · ${target.name}`,
                detail: `${isEs ? 'Ronda' : 'Round'} ${event.round}/${event.totalRounds || '?'} · ${event.snapshots} ${isEs ? 'cortes' : 'snapshots'}`,
                percent
              })
              updateActivity(actId, {
                detail: `${index + 1}/${targets.length} · ${target.name} · ${isEs ? 'Ronda' : 'Round'} ${event.round}/${event.totalRounds || '?'}`,
                percent
              })
            }
          })
          snapshots += result.snapshots
          pairings += result.pairings
          if (result.errors.length) failures += 1
          processed += 1
        } catch (reason) {
          if (controller.signal.aborted) break
          failures += 1
          console.error(reason)
        }
        if (index < targets.length - 1 && !controller.signal.aborted) await pause(650)
      }
      refresh()
      if (controller.signal.aborted) {
        showToast(
          isEs
            ? `Actualización detenida · ${processed} torneos procesados, ${snapshots} cortes y ${pairings} partidas.`
            : `Update stopped · ${processed} tournaments processed, ${snapshots} snapshots and ${pairings} games.`,
          'info'
        )
      } else {
        showToast(
          isEs
            ? `${processed} torneos actualizados · ${snapshots} cortes · ${pairings} partidas${failures ? ` · ${failures} con problemas` : ''}.`
            : `${processed} tournaments updated · ${snapshots} snapshots · ${pairings} games${failures ? ` · ${failures} with issues` : ''}.`,
          failures ? 'info' : 'success'
        )
      }
    } finally {
      endActivity(actId)
      abortRef.current = null
      setBusy(null)
      setProgress(null)
    }
  }

  return (
    <section className="player-tournament-tools">
      <div className="player-tournament-tools__head">
        <div>
          <span className="kicker">
            <Trophy size={13} /> Chess-Results
          </span>
          <h3>{isEs ? 'Torneos del jugador' : 'Player tournaments'}</h3>
          <p>
            {isEs
              ? 'Busca torneos nuevos por su ID FIDE e importa los que falten, o actualiza las rondas y pareos de los torneos ya guardados.'
              : 'Search for new tournaments by FIDE ID and import missing ones, or refresh published rounds and pairings for saved tournaments.'}
          </p>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="button button--primary button--sm"
            onClick={handleSearchNew}
            disabled={Boolean(busy)}
            title={
              fideId
                ? isEs
                  ? 'Buscar en Chess-Results los torneos publicados para este FIDE ID e importar los nuevos'
                  : 'Search Chess-Results for tournaments published for this FIDE ID and import new ones'
                : isEs
                  ? 'Agrega un ID FIDE para buscar torneos nuevos'
                  : 'Add a FIDE ID to search for new tournaments'
            }
          >
            {busy === 'search' ? (
              <LoaderCircle size={15} className="spin" />
            ) : (
              <Search size={15} />
            )}
            {isEs ? 'Buscar torneos nuevos' : 'Search new tournaments'}
          </button>
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={handleUpdateAll}
            disabled={Boolean(busy) || tournamentCount === 0}
            title={
              isEs
                ? 'Actualizar desde Chess-Results todos los torneos importados de este jugador'
                : 'Update every imported tournament for this player from Chess-Results'
            }
          >
            {busy === 'update' ? (
              <LoaderCircle size={15} className="spin" />
            ) : (
              <RefreshCw size={15} />
            )}
            {isEs
              ? `Actualizar sus torneos (${tournamentCount})`
              : `Update their tournaments (${tournamentCount})`}
          </button>
          {busy ? (
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={stop}
            >
              <Square size={13} />
              {isEs ? 'Detener' : 'Stop'}
            </button>
          ) : null}
        </div>
      </div>

      {!fideId ? (
        <small className="player-tournament-tools__hint">
          {isEs
            ? 'Para buscar torneos nuevos, agrega primero un ID FIDE en «Más → Editar perfil».'
            : 'To search for new tournaments, add a FIDE ID in “More → Edit profile” first.'}
        </small>
      ) : null}

      {progress ? (
        <div className="player-tournament-tools__progress" role="status" aria-live="polite">
          <div className="player-tournament-tools__progress-head">
            <span>
              <LoaderCircle size={13} className="spin" /> {progress.label}
            </span>
            <strong>{progress.percent}%</strong>
          </div>
          <div className="progress-track">
            <span style={{ width: `${Math.max(4, progress.percent)}%` }} />
          </div>
          <small>{progress.detail}</small>
        </div>
      ) : null}
    </section>
  )
}
