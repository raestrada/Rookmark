import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, Globe, LoaderCircle, Search } from 'lucide-react'
import { useIntl } from 'react-intl'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { parseFideIds } from '../lib/chessResultsPgns'
import {
  chessResultsTournamentSourceKey,
  chessResultsTournamentSourceUrl,
  fetchChessResultsTournamentExport,
  fetchChessResultsTournamentsByFideId,
  type ChessResultsTournamentSummary
} from '../lib/chessResultsTournaments'
import { Modal } from './Modal'
import { formatDuration } from '../lib/utils'

interface FideTournamentImportDialogProps {
  open: boolean
  onClose: () => void
}

interface TournamentCandidate extends ChessResultsTournamentSummary {
  fideId: string
  existing: boolean
  selected: boolean
  status?: 'queued' | 'importing' | 'imported' | 'failed'
  error?: string
}

interface FideSearchSummary {
  fideId: string
  playerName: string | null
  found: number
  missing: number
  error?: string
}

type ImportStage = 'downloading' | 'processing' | 'saving' | 'waiting'

interface ImportProgressState {
  index: number
  total: number
  name: string
  stage: ImportStage
  imported: number
  failed: number
  startedAt: number
}

interface SearchProgressState {
  index: number
  total: number
  fideId: string
  done: number
}

const IMPORT_STAGE_WEIGHT: Record<ImportStage, number> = {
  downloading: 0.15,
  processing: 0.55,
  saving: 0.85,
  waiting: 0
}

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

export function FideTournamentImportDialog({ open, onClose }: FideTournamentImportDialogProps) {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()
  const [fideInput, setFideInput] = useState('')
  const [searching, setSearching] = useState(false)
  const [importing, setImporting] = useState(false)
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summaries, setSummaries] = useState<FideSearchSummary[]>([])
  const [candidates, setCandidates] = useState<TournamentCandidate[]>([])
  const [progress, setProgress] = useState<ImportProgressState | null>(null)
  const [searchProgress, setSearchProgress] = useState<SearchProgressState | null>(null)
  const [report, setReport] = useState<{ imported: number; failed: number } | null>(null)

  const reset = () => {
    setFideInput('')
    setSearching(false)
    setImporting(false)
    setSearched(false)
    setError(null)
    setSummaries([])
    setCandidates([])
    setProgress(null)
    setSearchProgress(null)
    setReport(null)
  }

  useEffect(() => {
    if (open) reset()
  }, [open])

  const selected = useMemo(
    () => candidates.filter((candidate) => candidate.selected && !candidate.existing),
    [candidates]
  )
  const newCount = useMemo(() => candidates.filter((candidate) => !candidate.existing).length, [candidates])

  const importCompleted = progress ? progress.imported + progress.failed : 0
  const importPercent = progress
    ? Math.min(
        100,
        Math.round(
          ((importCompleted + IMPORT_STAGE_WEIGHT[progress.stage]) /
            Math.max(1, progress.total)) *
            100
        )
      )
    : 0
  const importElapsed = progress ? Math.max(0, (Date.now() - progress.startedAt) / 1000) : 0
  const importEta =
    progress && importCompleted > 0
      ? (importElapsed / importCompleted) * Math.max(0, progress.total - importCompleted)
      : null
  const importStageLabel = progress
    ? isEs
      ? progress.stage === 'downloading'
        ? 'Descargando clasificación…'
        : progress.stage === 'processing'
          ? 'Procesando Excel…'
          : progress.stage === 'saving'
            ? 'Guardando en SQLite…'
            : 'Listo, siguiente torneo…'
      : progress.stage === 'downloading'
        ? 'Downloading standings…'
        : progress.stage === 'processing'
          ? 'Parsing spreadsheet…'
          : progress.stage === 'saving'
            ? 'Saving to SQLite…'
            : 'Done, next tournament…'
    : ''
  const searchPercent = searchProgress
    ? Math.round((searchProgress.done / Math.max(1, searchProgress.total)) * 100)
    : 0

  const close = () => {
    if (importing) return
    reset()
    onClose()
  }

  const existingTournamentIds = () => {
    const ids = new Set<string>()
    for (const tournament of db.listTournaments()) {
      const match =
        tournament.sourceKey?.match(/chess-results-tnr-(\d+)/i) ??
        tournament.sourceUrl?.match(/tnr(\d+)\.aspx/i)
      if (match) ids.add(match[1])
    }
    return ids
  }

  const search = async () => {
    const ids = parseFideIds(fideInput)
    if (!ids.length) {
      setError(
        isEs
          ? 'Pega al menos un FIDE ID válido (4 a 12 dígitos).'
          : 'Paste at least one valid FIDE ID (4–12 digits).'
      )
      return
    }
    setSearching(true)
    setError(null)
    setReport(null)
    setSearched(false)
    setCandidates([])
    setSummaries([])
    const existing = existingTournamentIds()
    const byTnr = new Map<string, TournamentCandidate>()
    const nextSummaries: FideSearchSummary[] = []

    try {
      for (let index = 0; index < ids.length; index += 1) {
        const fideId = ids[index]
        setSearchProgress({ index: index + 1, total: ids.length, fideId, done: index })
        try {
          const found = await fetchChessResultsTournamentsByFideId(fideId)
          let missing = 0
          for (const tournament of found) {
            const isExisting = existing.has(tournament.tnr)
            if (!isExisting) missing += 1
            if (!byTnr.has(tournament.tnr)) {
              byTnr.set(tournament.tnr, {
                ...tournament,
                fideId,
                existing: isExisting,
                selected: !isExisting
              })
            }
          }
          nextSummaries.push({
            fideId,
            playerName: found[0]?.playerName ?? null,
            found: found.length,
            missing
          })
        } catch (reason) {
          nextSummaries.push({
            fideId,
            playerName: null,
            found: 0,
            missing: 0,
            error: reason instanceof Error ? reason.message : 'error'
          })
        }
        setSummaries([...nextSummaries])
        setSearchProgress({ index: index + 1, total: ids.length, fideId, done: index + 1 })
        if (index < ids.length - 1) await pause(300)
      }
      setCandidates(
        [...byTnr.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      )
      setSearched(true)
    } finally {
      setSearchProgress(null)
      setSearching(false)
    }
  }

  const toggle = (tnr: string) => {
    if (importing) return
    setCandidates((current) =>
      current.map((candidate) =>
        candidate.tnr === tnr && !candidate.existing
          ? { ...candidate, selected: !candidate.selected }
          : candidate
      )
    )
  }

  const selectAllNew = () => {
    if (importing) return
    setCandidates((current) =>
      current.map((candidate) => (candidate.existing ? candidate : { ...candidate, selected: true }))
    )
  }

  const clearSelection = () => {
    if (importing) return
    setCandidates((current) => current.map((candidate) => ({ ...candidate, selected: false })))
  }

  const importSelected = async () => {
    const queue = candidates.filter((candidate) => candidate.selected && !candidate.existing)
    if (!queue.length) return
    setImporting(true)
    setError(null)
    setReport(null)
    let imported = 0
    let failed = 0
    const startedAt = Date.now()
    try {
      setCandidates((current) =>
        current.map((item) =>
          queue.some((queued) => queued.tnr === item.tnr) ? { ...item, status: 'queued' } : item
        )
      )
      const { parseSpreadsheetBuffer } = await import('../lib/spreadsheet')
      for (let index = 0; index < queue.length; index += 1) {
        const candidate = queue[index]
        setCandidates((current) =>
          current.map((item) =>
            item.tnr === candidate.tnr ? { ...item, status: 'importing' } : item
          )
        )
        setProgress({
          index: index + 1,
          total: queue.length,
          name: candidate.name,
          stage: 'downloading',
          imported,
          failed,
          startedAt
        })
        try {
          const buffer = await fetchChessResultsTournamentExport(candidate.tnr)
          setProgress((current) => (current ? { ...current, stage: 'processing' } : current))
          const parsed = parseSpreadsheetBuffer(buffer, {
            name: candidate.name,
            dateText: candidate.date ?? undefined
          })
          setProgress((current) => (current ? { ...current, stage: 'saving' } : current))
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
          setCandidates((current) =>
            current.map((item) =>
              item.tnr === candidate.tnr
                ? { ...item, existing: true, selected: false, status: 'imported' }
                : item
            )
          )
        } catch (reason) {
          failed += 1
          setCandidates((current) =>
            current.map((item) =>
              item.tnr === candidate.tnr
                ? {
                    ...item,
                    status: 'failed',
                    error: reason instanceof Error ? reason.message : 'error'
                  }
                : item
            )
          )
        }
        setProgress((current) =>
          current ? { ...current, stage: 'waiting', imported, failed } : current
        )
        if (index < queue.length - 1) {
          // The public proxy allows 120 requests/minute; one export every 600 ms
          // keeps a large import below that limit.
          await pause(600)
        }
      }
      refresh()
      setReport({ imported, failed })
      showToast(
        isEs
          ? `${imported} ${imported === 1 ? 'torneo importado' : 'torneos importados'}${failed ? ` · ${failed} fallidos` : ''}.`
          : `${imported} ${imported === 1 ? 'tournament imported' : 'tournaments imported'}${failed ? ` · ${failed} failed` : ''}.`,
        failed ? 'info' : 'success'
      )
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }

  const footer = report ? (
    <button className="button button--primary" onClick={close}>
      {intl.formatMessage({ id: 'common.close' })}
    </button>
  ) : (
    <>
      <button className="button button--ghost" onClick={close} disabled={importing}>
        {intl.formatMessage({ id: 'common.cancel' })}
      </button>
      {searched ? (
        <button
          className="button button--primary"
          onClick={importSelected}
          disabled={importing || selected.length === 0}
        >
          {importing ? (
            <>
              <LoaderCircle size={16} className="spin" />
              {isEs
                ? `Importando ${progress?.index ?? 1}/${progress?.total ?? selected.length}…`
                : `Importing ${progress?.index ?? 1}/${progress?.total ?? selected.length}…`}
            </>
          ) : (
            <>
              <CheckCircle2 size={16} />
              {isEs
                ? `Importar seleccionados (${selected.length})`
                : `Import selected (${selected.length})`}
            </>
          )}
        </button>
      ) : (
        <button
          className="button button--primary"
          onClick={search}
          disabled={searching || !fideInput.trim()}
        >
          {searching ? (
            <>
              <LoaderCircle size={16} className="spin" />
              {isEs ? 'Buscando…' : 'Searching…'}
            </>
          ) : (
            <>
              <Search size={16} />
              {isEs ? 'Buscar torneos' : 'Search tournaments'}
            </>
          )}
        </button>
      )}
    </>
  )

  return (
    <Modal
      open={open}
      title={isEs ? 'Buscar torneos por FIDE ID' : 'Search tournaments by FIDE ID'}
      onClose={close}
      closeLabel={intl.formatMessage({ id: 'common.close' })}
      wide
      footer={footer}
    >
      <label className="field">
        <span>{isEs ? 'Uno o varios FIDE IDs' : 'One or more FIDE IDs'}</span>
        <div className="fide-search-row">
          <textarea
            className="pgn-textarea"
            value={fideInput}
            onChange={(event) => setFideInput(event.target.value)}
            placeholder={'3464687\n3490718'}
            rows={3}
            spellCheck={false}
            disabled={searching || importing}
          />
          <button
            className="button button--outline"
            onClick={search}
            disabled={searching || importing || !fideInput.trim()}
          >
            {searching ? <LoaderCircle size={16} className="spin" /> : <Globe size={16} />}
            {isEs ? 'Buscar' : 'Search'}
          </button>
        </div>
      </label>
      <p className="privacy-note">
        {isEs
          ? 'Se consulta el historial de torneos de Chess-Results para cada FIDE ID. Los torneos que ya están en tu biblioteca se marcan y no se vuelven a importar. Al importar se descarga la clasificación final en Excel y se guarda localmente.'
          : 'Chess-Results tournament history is queried for each FIDE ID. Tournaments already in your library are marked and skipped. Importing downloads the final-ranking Excel and stores it locally.'}
      </p>

      {searchProgress ? (
        <div className="fide-progress fide-progress--search" role="status" aria-live="polite">
          <div className="fide-progress__head">
            <span className="kicker">
              <Search size={13} className="spin" /> {isEs ? 'Buscando torneos' : 'Searching tournaments'}
            </span>
            <strong>
              {searchProgress.done}/{searchProgress.total}
            </strong>
          </div>
          <div className="progress-track progress-track--thick">
            <span style={{ width: `${searchPercent}%` }} />
          </div>
          <div className="fide-progress__meta">
            <span>FIDE {searchProgress.fideId}</span>
            <span>
              {isEs
                ? `${searchProgress.done} de ${searchProgress.total} completados`
                : `${searchProgress.done} of ${searchProgress.total} completed`}
            </span>
          </div>
        </div>
      ) : null}

      {progress ? (
        <div className="fide-progress fide-progress--import" role="status" aria-live="polite">
          <div className="fide-progress__head">
            <span className="kicker">
              <LoaderCircle size={13} className="spin" /> {isEs ? 'Importando torneos' : 'Importing tournaments'}
            </span>
            <strong>{importPercent}%</strong>
          </div>
          <div className="progress-track progress-track--thick">
            <span style={{ width: `${importPercent}%` }} />
          </div>
          <div className="fide-progress__meta">
            <strong>
              {progress.index}/{progress.total} · {progress.name}
            </strong>
            <span>{importStageLabel}</span>
          </div>
          <div className="fide-progress__counts">
            <span className="is-ok">
              {progress.imported} {isEs ? 'importados' : 'imported'}
            </span>
            <span className={progress.failed ? 'is-error' : undefined}>
              {progress.failed} {isEs ? 'fallidos' : 'failed'}
            </span>
            <span>{formatDuration(importElapsed)}</span>
            {importEta !== null ? (
              <span>
                ~{formatDuration(importEta)} {isEs ? 'restantes' : 'left'}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {summaries.length ? (
        <div className="fide-summary">
          {summaries.map((summary) => (
            <div className="fide-summary__row" key={summary.fideId}>
              <div>
                <strong>{summary.playerName ?? `FIDE ${summary.fideId}`}</strong>
                <small>
                  FIDE {summary.fideId} · {summary.found} {isEs ? 'torneos' : 'tournaments'}
                </small>
              </div>
              <span className={summary.error ? 'is-error' : undefined}>
                {summary.error
                  ? summary.error
                  : isEs
                    ? `${summary.missing} nuevos`
                    : `${summary.missing} new`}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {searched && !searching && candidates.length === 0 ? (
        <div className="empty-state empty-state--compact">
          <Globe size={26} />
          <p>
            {isEs
              ? 'No se encontraron torneos para esos FIDE IDs.'
              : 'No tournaments were found for those FIDE IDs.'}
          </p>
        </div>
      ) : null}

      {candidates.length ? (
        <>
          <div className="fide-tournament-toolbar">
            <span>
              {isEs
                ? `${newCount} nuevos de ${candidates.length} torneos · ${selected.length} seleccionados`
                : `${newCount} new of ${candidates.length} tournaments · ${selected.length} selected`}
            </span>
            <div className="row-actions">
              <button className="button button--outline button--sm" onClick={selectAllNew} disabled={importing}>
                {isEs ? 'Seleccionar nuevos' : 'Select new'}
              </button>
              <button className="button button--ghost button--sm" onClick={clearSelection} disabled={importing}>
                {isEs ? 'Quitar selección' : 'Clear selection'}
              </button>
            </div>
          </div>
          <ul className="fide-tournament-list">
            {candidates.map((candidate) => (
              <li
                key={candidate.tnr}
                className={[
                  'fide-tournament-row',
                  candidate.existing ? 'is-existing' : '',
                  candidate.status === 'failed' ? 'is-failed' : ''
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <label>
                  <input
                    type="checkbox"
                    checked={candidate.selected && !candidate.existing}
                    disabled={candidate.existing || importing}
                    onChange={() => toggle(candidate.tnr)}
                  />
                  <div>
                    <strong>{candidate.name}</strong>
                    <small>
                      {candidate.date ?? '—'} · {candidate.federation ?? '—'} ·{' '}
                      {candidate.players !== null
                        ? isEs
                          ? `${candidate.players} jugadores`
                          : `${candidate.players} players`
                        : '—'}
                      {candidate.rank !== null
                        ? ` · ${isEs ? 'puesto' : 'rank'} ${candidate.rank}`
                        : ''}{' '}
                      · {candidate.playerName}
                    </small>
                    {candidate.error ? <small className="is-error">{candidate.error}</small> : null}
                  </div>
                </label>
                {candidate.existing ? (
                  <span className="soft-badge">{isEs ? 'Ya existe' : 'Already saved'}</span>
                ) : candidate.status === 'importing' ? (
                  <LoaderCircle size={16} className="spin" />
                ) : candidate.status === 'queued' ? (
                  <span className="soft-badge">{isEs ? 'En cola' : 'Queued'}</span>
                ) : candidate.status === 'failed' ? (
                  <AlertCircle size={16} className="is-error" />
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {report ? (
        <div className={`import-status ${report.failed ? 'is-partial' : 'is-final'}`}>
          <CheckCircle2 size={15} />
          <span>
            {isEs
              ? `${report.imported} ${report.imported === 1 ? 'torneo importado' : 'torneos importados'}${report.failed ? ` · ${report.failed} fallidos` : ''}.`
              : `${report.imported} ${report.imported === 1 ? 'tournament imported' : 'tournaments imported'}${report.failed ? ` · ${report.failed} failed` : ''}.`}
          </span>
        </div>
      ) : null}

      {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
    </Modal>
  )
}
