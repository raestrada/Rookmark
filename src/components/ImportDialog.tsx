import { useRef, useState } from 'react'
import { FileSpreadsheet, LockKeyhole, UploadCloud } from 'lucide-react'
import { useIntl } from 'react-intl'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'
import { safeExternalUrl } from '../lib/utils'
import { Modal } from './Modal'

interface ImportDialogProps {
  open: boolean
  onClose: () => void
}

export function ImportDialog({ open, onClose }: ImportDialogProps) {
  const intl = useIntl()
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [name, setName] = useState('')
  const [dateText, setDateText] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setFiles([])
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
    setFiles(valid)
    if (!name) setName(valid[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim())
  }

  const submit = async () => {
    if (!files.length) {
      inputRef.current?.click()
      return
    }
    setBusy(true)
    setError(null)
    try {
      const fallbackName = name.trim() || files[0].name.replace(/\.[^.]+$/, '')
      const { mergeTournamentPlayers, parseSpreadsheetFile } = await import('../lib/spreadsheet')
      const parsedFiles = []
      for (const file of files) {
        parsedFiles.push(await parseSpreadsheetFile(file, { name: fallbackName, dateText }))
      }
      const players = mergeTournamentPlayers(parsedFiles.flatMap((parsed) => parsed.players)).sort(
        (a, b) => (a.rank ?? 99999) - (b.rank ?? 99999)
      )
      if (!players.length) throw new Error('empty')
      const federationCounts = new Map<string, number>()
      for (const player of players) {
        if (player.federation) federationCounts.set(player.federation, (federationCounts.get(player.federation) ?? 0) + 1)
      }
      const federation =
        [...federationCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
      const parsed = {
        name: fallbackName,
        federation,
        players,
        sheetNames: parsedFiles.flatMap((item) => item.sheetNames),
        warnings: parsedFiles.flatMap((item) => item.warnings)
      }
      await db.importTournament(parsed, {
        name: fallbackName,
        dateText: dateText.trim(),
        sourceUrl: safeExternalUrl(sourceUrl) ?? '',
        filename: files.map((file) => file.name).join(', ')
      })
      refresh()
      showToast(intl.formatMessage({ id: 'import.success' }), 'success')
      reset()
      onClose()
    } catch (reason) {
      console.error(reason)
      setError(intl.formatMessage({ id: reason instanceof Error && reason.message === 'empty' ? 'errors.emptyFile' : 'import.error' }))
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
          <button className="button button--primary" onClick={submit} disabled={busy}>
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
            ? files.length === 1
              ? files[0].name
              : `${files[0].name} +${files.length - 1}`
            : intl.formatMessage({ id: 'import.dropTitle' })}
        </strong>
        <span>
          {files.length
            ? files.map((file) => `${(file.size / 1024).toFixed(1)} KB`).join(' · ')
            : intl.formatMessage({ id: 'import.dropHint' })}
        </span>
        {!files.length ? <span className="text-button">{intl.formatMessage({ id: 'import.choose' })}</span> : null}
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          multiple
          hidden
          onChange={(event) => acceptFiles([...(event.target.files ?? [])])}
        />
      </div>

      {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}

      <p className="privacy-note">
        <LockKeyhole size={15} />
        {intl.formatMessage({ id: 'import.privateNotice' })}
      </p>
    </Modal>
  )
}
