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
import { normalizeName, safeExternalUrl } from '../lib/utils'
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
  const [error, setError] = useState<string | null>(null)
  const previewing = previews.some((preview) => preview.status === 'loading')
  const totalPlayers = previews.reduce((total, preview) => total + preview.players, 0)
  const tournamentNames = new Set(
    previews.flatMap((preview) => (preview.detectedName ? [normalizeName(preview.detectedName)] : []))
  )
  const tournamentSources = new Set(
    previews.flatMap((preview) => (preview.sourceUrl ? [preview.sourceUrl] : []))
  )
  const mixedTournaments = tournamentNames.size > 1 || tournamentSources.size > 1

  const reset = () => {
    previewToken.current += 1
    setFiles([])
    setPreviews([])
    setName('')
    setDateText('')
    setSourceUrl('')
    setError(null)
    setBusy(false)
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
        sourceUrl: null
      }))
    )
    const stem = combined[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
    setName((current) => current || stem)
    void import('../lib/spreadsheet')
      .then(async ({ parseSpreadsheetFile }) => {
        const results: FilePreview[] = []
        for (const file of combined) {
          try {
            const parsed = await parseSpreadsheetFile(file, { name: '' })
            results.push({
              status: parsed.players.length ? 'players' : parsed.isChessResults ? 'details' : 'empty',
              players: parsed.players.length,
              detectedName: parsed.detectedName ?? null,
              isChessResults: Boolean(parsed.isChessResults),
              dateText: parsed.dateText ?? null,
              sourceUrl: parsed.sourceUrl ?? null
            })
          } catch {
            results.push({
              status: 'empty',
              players: 0,
              detectedName: null,
              isChessResults: false,
              dateText: null,
              sourceUrl: null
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
    try {
      const stem = files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
      const { mergeTournamentPlayers, parseSpreadsheetFile } = await import('../lib/spreadsheet')
      const parsedFiles = []
      for (const file of files) {
        parsedFiles.push(await parseSpreadsheetFile(file, { name: '', dateText }))
      }
      const detectedNames = new Set(
        parsedFiles.flatMap((parsed) => (parsed.detectedName ? [normalizeName(parsed.detectedName)] : []))
      )
      const detectedSources = new Set(
        parsedFiles.flatMap((parsed) => (parsed.sourceUrl ? [parsed.sourceUrl] : []))
      )
      if (detectedNames.size > 1 || detectedSources.size > 1) throw new Error('mixed-tournaments')
      const sourceMetadata = parsedFiles.find((parsed) => parsed.detectedName || parsed.sourceUrl || parsed.dateText)
      const nameIsStillAutomatic = !name.trim() || name.trim() === stem
      const resolvedName =
        (nameIsStillAutomatic ? sourceMetadata?.detectedName : name.trim()) ||
        name.trim() ||
        sourceMetadata?.detectedName ||
        stem
      const resolvedDate = dateText.trim() || sourceMetadata?.dateText || ''
      const resolvedSource = safeExternalUrl(sourceUrl) ?? safeExternalUrl(sourceMetadata?.sourceUrl) ?? ''
      const players = mergeTournamentPlayers(parsedFiles.flatMap((parsed) => parsed.players)).sort(
        (a, b) => (a.rank ?? 99999) - (b.rank ?? 99999)
      )
      if (!players.length) {
        if (sourceMetadata?.isChessResults) {
          if (sourceMetadata.detectedName) setName(sourceMetadata.detectedName)
          if (sourceMetadata.dateText) setDateText(sourceMetadata.dateText)
          if (sourceMetadata.sourceUrl) setSourceUrl(sourceMetadata.sourceUrl)
          throw new Error('metadata-only')
        }
        throw new Error('empty')
      }
      const federationCounts = new Map<string, number>()
      for (const player of players) {
        if (player.federation) federationCounts.set(player.federation, (federationCounts.get(player.federation) ?? 0) + 1)
      }
      const federation =
        [...federationCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
        sourceMetadata?.federation ??
        null
      const parsed = {
        name: resolvedName,
        federation,
        players,
        sheetNames: parsedFiles.flatMap((item) => item.sheetNames),
        warnings: parsedFiles.flatMap((item) => item.warnings),
        detectedName: sourceMetadata?.detectedName ?? null,
        dateText: resolvedDate,
        sourceUrl: resolvedSource,
        isChessResults: parsedFiles.some((item) => item.isChessResults)
      }
      const tournamentId = await db.importTournament(parsed, {
        name: resolvedName,
        dateText: resolvedDate,
        sourceUrl: resolvedSource,
        filename: files.map((file) => file.name).join(', ')
      })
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
    }
  }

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
            {busy ? intl.formatMessage({ id: 'import.importing' }) : intl.formatMessage({ id: 'import.importAction' })}
          </button>
        </>
      }
    >
      <p className="modal-intro">{intl.formatMessage({ id: 'import.subtitle' })}</p>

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
        <span>{files.length ? intl.formatMessage({ id: 'import.choose' }) : intl.formatMessage({ id: 'import.dropHint' })}</span>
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
                  <small>{(file.size / 1024).toFixed(1)} KB</small>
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

      {mixedTournaments && !error ? (
        <div className="inline-alert inline-alert--warning">
          <AlertTriangle size={16} />
          <span>{intl.formatMessage({ id: 'errors.mixedTournaments' })}</span>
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
