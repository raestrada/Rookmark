import { useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  LoaderCircle,
  LockKeyhole,
  UploadCloud,
  X
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { useNavigate } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'
import { paintFrame } from '../lib/asyncYield'
import { normalizeName, formatDuration, safeExternalUrl } from '../lib/utils'
import { Modal } from './Modal'

interface ImportDialogProps {
  open: boolean
  onClose: () => void
}

interface FilePreview {
  status: 'loading' | 'players' | 'details' | 'empty'
  players: number
  detectedName: string | null
  isChessResults: boolean
  dateText: string | null
  sourceUrl: string | null
  round: number | null
  totalRounds: number | null
  isFinal: boolean
  snapshotType: string | null
}

export function ImportDialog({ open, onClose }: ImportDialogProps) {
  const intl = useIntl()
  const navigate = useNavigate()
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const previewToken = useRef(0)
  const [files, setFiles] = useState<File[]>([])
  const [previews, setPreviews] = useState<FilePreview[]>([])
  const [name, setName] = useState('')
  const [dateText, setDateText] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{
    phase: 'parsing' | 'importing'
    index: number
    total: number
    name: string
    startedAt: number
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const previewing = previews.some((preview) => preview.status === 'loading')
  const totalPlayers = previews.reduce((total, preview) => total + preview.players, 0)
  const tournamentNames = new Set(
    previews.flatMap((preview) => (preview.detectedName ? [normalizeName(preview.detectedName)] : []))
  )
  const tournamentSources = new Set(previews.flatMap((preview) => (preview.sourceUrl ? [preview.sourceUrl] : [])))
  const mixedTournaments = tournamentNames.size > 1 || tournamentSources.size > 1
  const finalDetected = previews.some((preview) => preview.isFinal)
  const latestRound = previews.reduce((latest, preview) => Math.max(latest, preview.round ?? -1), -1)
  const detectedTotalRounds = previews.reduce((total, preview) => Math.max(total, preview.totalRounds ?? 0), 0)

  const snapshotLabel = (preview: FilePreview | undefined): string | null => {
    if (!preview) return null
    if (preview.snapshotType === 'details') return intl.formatMessage({ id: 'import.fileDetails' })
    if (preview.isFinal) return intl.formatMessage({ id: 'import.finalRanking' })
    if (preview.round === 0) return intl.formatMessage({ id: 'import.startingList' })
    if (preview.round !== null) {
      return detectedTotalRounds
        ? intl.formatMessage({ id: 'import.roundOf' }, { round: preview.round, total: detectedTotalRounds })
        : intl.formatMessage({ id: 'import.roundSnapshot' }, { round: preview.round })
    }
    return null
  }

  const reset = () => {
    previewToken.current += 1
    setFiles([])
    setPreviews([])
    setName('')
    setDateText('')
    setSourceUrl('')
    setError(null)
    setBusy(false)
    setProgress(null)
  }

  const close = () => {
    if (busy) return
    reset()
    onClose()
  }

  const acceptFiles = (candidates: File[]) => {
    if (!candidates.length) return
    const valid = candidates.filter((file) =>
      ['xlsx', 'xls', 'csv'].includes(file.name.split('.').pop()?.toLowerCase() ?? '')
    )
    if (valid.length !== candidates.length) {
      setError(intl.formatMessage({ id: 'errors.unsupportedFile' }))
    } else {
      setError(null)
    }
    if (!valid.length) return
    const combined = [...files, ...valid].filter(
      (file, index, all) => all.findIndex((item) => item.name === file.name && item.size === file.size) === index
    )
    const token = previewToken.current + 1
    previewToken.current = token
    setFiles(combined)
    setPreviews(
      combined.map(() => ({
        status: 'loading',
        players: 0,
        detectedName: null,
        isChessResults: false,
        dateText: null,
        sourceUrl: null,
        round: null,
        totalRounds: null,
        isFinal: false,
        snapshotType: null
      }))
    )
    const stem = combined[0].name
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim()
    setName((current) => current || stem)
    void import('../lib/spreadsheet')
      .then(async ({ parseSpreadsheetFile }) => {
        const results: FilePreview[] = []
        for (const file of combined) {
          try {
            await paintFrame()
            const parsed = await parseSpreadsheetFile(file, { name: '' })
            results.push({
              status: parsed.players.length ? 'players' : parsed.isChessResults ? 'details' : 'empty',
              players: parsed.players.length,
              detectedName: parsed.detectedName ?? null,
              isChessResults: Boolean(parsed.isChessResults),
              dateText: parsed.dateText ?? null,
              sourceUrl: parsed.sourceUrl ?? null,
              round: parsed.round ?? null,
              totalRounds: parsed.totalRounds ?? null,
              isFinal: Boolean(parsed.isFinal),
              snapshotType: parsed.snapshotType ?? null
            })
          } catch {
            results.push({
              status: 'empty',
              players: 0,
              detectedName: null,
              isChessResults: false,
              dateText: null,
              sourceUrl: null,
              round: null,
              totalRounds: null,
              isFinal: false,
              snapshotType: null
            })
          }
        }
        return results
      })
      .then((results) => {
        if (previewToken.current !== token) return
        setPreviews(results)
        const metadata = results.find((result) => result.detectedName || result.sourceUrl || result.dateText)
        if (metadata?.detectedName) {
          setName((current) => (!current || current === stem ? metadata.detectedName! : current))
        }
        if (metadata?.dateText) setDateText((current) => current || metadata.dateText!)
        if (metadata?.sourceUrl) setSourceUrl((current) => current || metadata.sourceUrl!)
      })
      .catch(() => undefined)
  }

  const removeFile = (index: number) => {
    previewToken.current += 1
    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
    setPreviews((current) => current.filter((_, itemIndex) => itemIndex !== index))
  }

  const submit = async () => {
    if (!files.length) {
      inputRef.current?.click()
      return
    }
    setBusy(true)
    setError(null)
    const startedAt = Date.now()
    try {
      const stem = files[0].name
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .trim()
      const { parseSpreadsheetFile } = await import('../lib/spreadsheet')
      const parsedFiles = []
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        setProgress({
          phase: 'parsing',
          index: index + 1,
          total: files.length,
          name: file.name,
          startedAt
        })
        await paintFrame()
        parsedFiles.push(await parseSpreadsheetFile(file, { name: '', dateText }))
      }
      const detectedNames = new Set(
        parsedFiles.flatMap((parsed) => (parsed.detectedName ? [normalizeName(parsed.detectedName)] : []))
      )
      const detectedSources = new Set(parsedFiles.flatMap((parsed) => (parsed.sourceUrl ? [parsed.sourceUrl] : [])))
      if (detectedNames.size > 1 || detectedSources.size > 1) throw new Error('mixed-tournaments')

      const nameMetadata = parsedFiles.find((parsed) => parsed.detectedName)
      const dateMetadata = parsedFiles.find((parsed) => parsed.dateText)
      const sourceMetadata = parsedFiles.find((parsed) => parsed.sourceUrl || parsed.sourceKey)
      const federation = parsedFiles.find((parsed) => parsed.federation)?.federation ?? null
      const sourceKey = parsedFiles.find((parsed) => parsed.sourceKey)?.sourceKey ?? null
      const maxTotalRounds = parsedFiles.reduce((max, parsed) => Math.max(max, parsed.totalRounds ?? 0), 0)
      const nameIsStillAutomatic = !name.trim() || name.trim() === stem
      const resolvedName =
        (nameIsStillAutomatic ? nameMetadata?.detectedName : name.trim()) ||
        name.trim() ||
        nameMetadata?.detectedName ||
        stem
      const resolvedDate = dateText.trim() || dateMetadata?.dateText || ''
      const resolvedSource = safeExternalUrl(sourceUrl) ?? safeExternalUrl(sourceMetadata?.sourceUrl) ?? ''

      const playerFiles = parsedFiles
        .map((parsed, index) => ({ parsed, file: files[index] }))
        .filter((entry) => entry.parsed.players.length > 0)
        .sort((a, b) => (a.parsed.round ?? 999) - (b.parsed.round ?? 999))

      if (!playerFiles.length) {
        if (sourceMetadata?.isChessResults || nameMetadata?.isChessResults) {
          if (nameMetadata?.detectedName) setName(nameMetadata.detectedName)
          if (dateMetadata?.dateText) setDateText(dateMetadata.dateText)
          if (sourceMetadata?.sourceUrl) setSourceUrl(sourceMetadata.sourceUrl)
          throw new Error('metadata-only')
        }
        throw new Error('empty')
      }

      let tournamentId: string | null = null
      for (let index = 0; index < playerFiles.length; index += 1) {
        const entry = playerFiles[index]
        setProgress({
          phase: 'importing',
          index: index + 1,
          total: playerFiles.length,
          name: entry.file.name,
          startedAt
        })
        tournamentId = await db.importTournament(
          { ...entry.parsed, federation: entry.parsed.federation ?? federation },
          {
            name: resolvedName,
            dateText: resolvedDate,
            sourceUrl: resolvedSource,
            filename: entry.file.name,
            sourceKey: sourceKey ?? undefined,
            round: entry.parsed.round ?? null,
            totalRounds: maxTotalRounds || entry.parsed.totalRounds || null,
            isFinal: Boolean(entry.parsed.isFinal),
            lastSourceUpdate: entry.parsed.lastSourceUpdate ?? null,
            snapshotType: entry.parsed.snapshotType ?? null
          }
        )
      }
      if (!tournamentId) throw new Error('empty')
      refresh()
      showToast(intl.formatMessage({ id: 'import.success' }), 'success')
      reset()
      onClose()
      navigate(`/tournament/${tournamentId}`)
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : ''
      if (!['metadata-only', 'empty', 'mixed-tournaments'].includes(code)) console.error(reason)
      setError(
        intl.formatMessage({
          id:
            code === 'metadata-only'
              ? 'errors.metadataOnly'
              : code === 'mixed-tournaments'
                ? 'errors.mixedTournaments'
                : code === 'empty'
                  ? 'errors.emptyFile'
                  : 'import.error'
        })
      )
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const progressPercent = progress
    ? Math.round(
        (progress.phase === 'parsing' ? 0 : 40) +
          (progress.index / Math.max(1, progress.total)) * (progress.phase === 'parsing' ? 40 : 60)
      )
    : 0
  const progressElapsed = progress ? Math.max(0, (Date.now() - progress.startedAt) / 1000) : 0

  return (
    <Modal
      open={open}
      title={intl.formatMessage({ id: 'import.title' })}
      onClose={close}
      closeLabel={intl.formatMessage({ id: 'common.close' })}
      footer={
        <>
          <button className="button button--ghost" onClick={close} disabled={busy}>
            {intl.formatMessage({ id: 'common.cancel' })}
          </button>
          <button className="button button--primary" onClick={submit} disabled={busy || previewing || mixedTournaments}>
            {busy
              ? `${intl.formatMessage({ id: 'import.importing' })}${
                  progress ? ` ${progress.index}/${progress.total}` : ''
                }`
              : intl.formatMessage({ id: 'import.importAction' })}
          </button>
        </>
      }
    >
      <p className="modal-intro">{intl.formatMessage({ id: 'import.subtitle' })}</p>

      {progress ? (
        <div className="fide-progress fide-progress--import" role="status" aria-live="polite">
          <div className="fide-progress__head">
            <span className="kicker">
              <LoaderCircle size={13} className="spin" />{' '}
              {progress.phase === 'parsing'
                ? intl.formatMessage({ id: 'common.loading' })
                : intl.formatMessage({ id: 'import.importing' })}
            </span>
            <strong>{progressPercent}%</strong>
          </div>
          <div className="progress-track progress-track--thick">
            <span style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="fide-progress__meta">
            <strong>
              {progress.index}/{progress.total} · {progress.name}
            </strong>
            <span>
              {progress.phase === 'parsing'
                ? intl.formatMessage({ id: 'import.fileLabel' })
                : intl.formatMessage({ id: 'import.finalRanking' })}{' '}
              · {formatDuration(progressElapsed)}
            </span>
          </div>
        </div>
      ) : null}

      <div
        className={`drop-zone ${dragging ? 'is-dragging' : ''} ${files.length ? 'has-file' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          acceptFiles([...event.dataTransfer.files])
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => (event.key === 'Enter' || event.key === ' ') && inputRef.current?.click()}
      >
        {files.length ? <FileSpreadsheet size={30} /> : <UploadCloud size={30} />}
        <strong>
          {files.length
            ? previewing
              ? intl.formatMessage({ id: 'common.loading' })
              : intl.formatMessage({ id: 'import.fileLabel' })
            : intl.formatMessage({ id: 'import.dropTitle' })}
        </strong>
        <span>
          {files.length ? intl.formatMessage({ id: 'import.choose' }) : intl.formatMessage({ id: 'import.dropHint' })}
        </span>
        {!files.length ? <span className="text-button">{intl.formatMessage({ id: 'import.choose' })}</span> : null}
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          multiple
          hidden
          onChange={(event) => {
            acceptFiles([...(event.target.files ?? [])])
            event.currentTarget.value = ''
          }}
        />
      </div>

      {files.length ? (
        <div className="import-files">
          <div className="import-files__summary">
            <span>
              <strong>{files.length}</strong> ·{' '}
              {intl.formatMessage({ id: 'common.playersCount' }, { count: totalPlayers })}
            </span>
            {previewing ? (
              <LoaderCircle size={15} className="spin" />
            ) : mixedTournaments ? (
              <AlertTriangle size={16} className="text-warning" />
            ) : totalPlayers > 0 ? (
              <CheckCircle2 size={16} className="text-success" />
            ) : (
              <Info size={16} className="text-warning" />
            )}
          </div>
          {files.map((file, index) => {
            const preview = previews[index]
            return (
              <div className={`import-file is-${preview?.status ?? 'loading'}`} key={`${file.name}-${file.size}`}>
                <span className="import-file__icon">
                  {preview?.status === 'players' ? (
                    <CheckCircle2 size={19} />
                  ) : preview?.status === 'details' ? (
                    <Info size={19} />
                  ) : preview?.status === 'empty' ? (
                    <AlertCircle size={19} />
                  ) : (
                    <LoaderCircle size={19} className="spin" />
                  )}
                </span>
                <span className="import-file__body">
                  <strong>{file.name}</strong>
                  {preview?.detectedName ? (
                    <small className="import-file__tournament" title={preview.detectedName}>
                      {preview.detectedName}
                    </small>
                  ) : null}
                  <small>
                    {snapshotLabel(preview) ? <>{snapshotLabel(preview)} · </> : null}
                    {(file.size / 1024).toFixed(1)} KB
                  </small>
                </span>
                <span className="import-file__badge">
                  {!preview || preview.status === 'loading'
                    ? intl.formatMessage({ id: 'common.loading' })
                    : preview.status === 'players'
                      ? intl.formatMessage({ id: 'common.playersCount' }, { count: preview.players })
                      : preview.status === 'details'
                        ? intl.formatMessage({ id: 'import.fileDetails' })
                        : intl.formatMessage({ id: 'import.fileNoTable' })}
                </span>
                <button
                  type="button"
                  className="icon-button import-file__remove"
                  aria-label={intl.formatMessage({ id: 'common.delete' })}
                  onClick={() => removeFile(index)}
                  disabled={busy || previewing}
                >
                  <X size={14} />
                </button>
              </div>
            )
          })}
        </div>
      ) : null}

      {files.length ? (
        <div className="import-metadata">
          <div className="field-grid">
            <label className="field">
              <span>{intl.formatMessage({ id: 'import.tournamentName' })}</span>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Rookmark Open 2026" />
            </label>
            <label className="field">
              <span>{intl.formatMessage({ id: 'import.dateLabel' })}</span>
              <input value={dateText} onChange={(event) => setDateText(event.target.value)} placeholder="2026-05-18" />
            </label>
          </div>

          <label className="field">
            <span>
              {intl.formatMessage({ id: 'import.sourceUrl' })} <em>{intl.formatMessage({ id: 'common.optional' })}</em>
            </span>
            <input
              type="url"
              value={sourceUrl}
              onChange={(event) => setSourceUrl(event.target.value)}
              placeholder="https://"
              inputMode="url"
            />
          </label>
        </div>
      ) : null}

      {mixedTournaments && !error ? (
        <div className="inline-alert inline-alert--warning">
          <AlertTriangle size={16} />
          <span>{intl.formatMessage({ id: 'errors.mixedTournaments' })}</span>
        </div>
      ) : null}
      {!previewing && !mixedTournaments && totalPlayers > 0 && !error ? (
        <div className={`import-status ${finalDetected ? 'is-final' : 'is-partial'}`}>
          {finalDetected ? <CheckCircle2 size={17} /> : <Info size={17} />}
          <span>
            {finalDetected
              ? intl.formatMessage({ id: 'import.finalDetected' })
              : latestRound > 0
                ? intl.formatMessage(
                    { id: detectedTotalRounds ? 'import.notFinalNotice' : 'import.notFinalNoRound' },
                    { round: latestRound, total: detectedTotalRounds }
                  )
                : intl.formatMessage({ id: 'import.startingNotice' })}
          </span>
        </div>
      ) : null}
      {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}

      <p className="privacy-note">
        <LockKeyhole size={15} />
        {intl.formatMessage({ id: 'import.privateNotice' })}
      </p>
    </Modal>
  )
}
