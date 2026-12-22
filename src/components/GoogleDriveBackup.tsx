import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FolderOpen,
  LoaderCircle,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import { Pagination, usePagination } from './Pagination'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { paintFrame } from '../lib/asyncYield'
import {
  DEFAULT_GOOGLE_DRIVE_CLIENT_ID,
  GOOGLE_DRIVE_CLIENT_ID_KEY,
  GoogleDriveAuthError,
  buildBackupFilename,
  clearStoredGoogleDriveSession,
  deleteRookmarkBackup,
  downloadRookmarkBackup,
  ensureRookmarkBackupFolder,
  fetchGoogleAccountEmail,
  listRookmarkBackups,
  loadGoogleIdentityServices,
  readStoredGoogleDriveSession,
  requestGoogleAccessToken,
  uploadRookmarkBackup,
  writeStoredGoogleDriveSession,
  type DriveBackupFile,
  type DriveBackupFolder,
  type GoogleAccessToken
} from '../lib/googleDrive'

type BusyAction = 'connect' | 'list' | 'backup' | 'restore' | 'delete' | null

function formatBytes(value: number): string {
  if (!value) return '0 MB'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)))
  return `${(value / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`
}

function readStoredClientId(): string {
  const fromEnv = (import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID ?? '').trim()
  const fallback = fromEnv || DEFAULT_GOOGLE_DRIVE_CLIENT_ID
  try {
    return (localStorage.getItem(GOOGLE_DRIVE_CLIENT_ID_KEY) ?? fallback).trim()
  } catch {
    return fallback
  }
}

export function GoogleDriveBackup() {
  const { db, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const isEs = locale.startsWith('es')
  const [clientId, setClientId] = useState(readStoredClientId)
  const [clientInput, setClientInput] = useState(readStoredClientId)
  const [editingClient, setEditingClient] = useState(() => !readStoredClientId())
  const [token, setToken] = useState<GoogleAccessToken | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [folder, setFolder] = useState<DriveBackupFolder | null>(null)
  const [backups, setBackups] = useState<DriveBackupFile[]>([])
  const [busy, setBusy] = useState<BusyAction>(null)
  const [error, setError] = useState<string | null>(null)
  const backupPager = usePagination(backups, 5, folder?.backupsId ?? '')

  const persistSession = (nextToken: GoogleAccessToken, account: string | null) => {
    writeStoredGoogleDriveSession({
      clientId,
      accessToken: nextToken.accessToken,
      expiresAt: nextToken.expiresAt,
      email: account
    })
  }

  const handleError = (reason: unknown) => {
    if (reason instanceof GoogleDriveAuthError) {
      clearStoredGoogleDriveSession()
      setToken(null)
      setEmail(null)
      setFolder(null)
      setBackups([])
      setError(
        isEs
          ? 'La sesión de Google expiró o fue revocada. Vuelve a conectar.'
          : 'Your Google session expired or was revoked. Reconnect.'
      )
      return
    }
    const raw = reason instanceof Error ? reason.message : String(reason)
    if (raw.includes('popup') || raw.includes('window')) {
      setError(
        isEs
          ? 'El navegador bloqueó la ventana de Google. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.'
          : 'The browser blocked the Google window. Allow pop-ups for this site and try again.'
      )
      return
    }
    if (raw === 'google-identity-load-failed' || raw === 'google-identity-unavailable') {
      setError(
        isEs
          ? 'No se pudo cargar Google Identity Services. Revisa la conexión o los bloqueadores de scripts.'
          : 'Google Identity Services could not load. Check your connection or script blockers.'
      )
      return
    }
    if (raw.startsWith('google-drive-403')) {
      setError(
        isEs
          ? 'Google Drive rechazó la petición. Comprueba que la Google Drive API está habilitada en el proyecto del Client ID.'
          : 'Google Drive rejected the request. Check that the Google Drive API is enabled in the Client ID project.'
      )
      return
    }
    setError(raw)
  }

  useEffect(() => {
    let active = true
    const restoreSession = async () => {
      // Preload so a fresh token request can open directly if needed.
      await loadGoogleIdentityServices().catch(() => undefined)
      if (!active) return
      const stored = readStoredGoogleDriveSession()
      if (!stored || stored.clientId !== clientId) {
        if (stored) clearStoredGoogleDriveSession()
        return
      }
      let nextToken: GoogleAccessToken = {
        accessToken: stored.accessToken,
        expiresAt: stored.expiresAt
      }
      if (nextToken.expiresAt <= Date.now() + 5000) {
        try {
          nextToken = await requestGoogleAccessToken(clientId)
        } catch {
          clearStoredGoogleDriveSession()
          if (active) {
            setError(
              isEs
                ? 'La sesión de Google expiró. Pulsa Conectar para renovarla.'
                : 'Your Google session expired. Click Connect to renew it.'
            )
          }
          return
        }
      }
      if (!active) return
      setToken(nextToken)
      setEmail(stored.email)
      persistSession(nextToken, stored.email)
      setBusy('list')
      try {
        const nextFolder = await ensureRookmarkBackupFolder(nextToken)
        if (!active) return
        setFolder(nextFolder)
        const files = await listRookmarkBackups(nextToken, nextFolder.backupsId)
        if (active) setBackups(files)
      } catch (reason) {
        if (active) handleError(reason)
      } finally {
        if (active) setBusy(null)
      }
    }
    void restoreSession()
    return () => {
      active = false
    }
    // Restore only when the configured client changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId])

  useEffect(() => {
    if (!token) return
    const delay = Math.max(0, token.expiresAt - Date.now())
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const refreshed = await requestGoogleAccessToken(clientId)
          setToken(refreshed)
          persistSession(refreshed, email)
        } catch {
          clearStoredGoogleDriveSession()
          setToken(null)
          setEmail(null)
          setFolder(null)
          setBackups([])
          setError(
            isEs
              ? 'La sesión de Google expiró. Vuelve a conectar.'
              : 'Your Google session expired. Reconnect.'
          )
        }
      })()
    }, delay)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, clientId, email, isEs])

  const connected = Boolean(token && token.expiresAt > Date.now())

  const saveClientId = () => {
    const next = clientInput.trim()
    try {
      if (next) localStorage.setItem(GOOGLE_DRIVE_CLIENT_ID_KEY, next)
      else localStorage.removeItem(GOOGLE_DRIVE_CLIENT_ID_KEY)
    } catch {
      // Storage can be unavailable in private contexts; the session still works.
    }
    clearStoredGoogleDriveSession()
    setClientId(next)
    setEditingClient(!next)
    setToken(null)
    setEmail(null)
    setFolder(null)
    setBackups([])
    setError(null)
  }

  const loadBackups = async (nextToken: GoogleAccessToken, folderId?: string) => {
    const files = await listRookmarkBackups(nextToken, folderId)
    setBackups(files)
    return files
  }

  const connect = async () => {
    if (!clientId || busy) {
      if (!clientId) setEditingClient(true)
      return
    }
    setBusy('connect')
    setError(null)
    try {
      const nextToken = await requestGoogleAccessToken(clientId)
      setToken(nextToken)
      const account = await fetchGoogleAccountEmail(nextToken).catch(() => null)
      setEmail(account)
      persistSession(nextToken, account)
      const nextFolder = await ensureRookmarkBackupFolder(nextToken)
      setFolder(nextFolder)
      await loadBackups(nextToken, nextFolder.backupsId)
      showToast(
        isEs ? 'Google Drive conectado correctamente.' : 'Google Drive connected successfully.',
        'success'
      )
    } catch (reason) {
      handleError(reason)
    } finally {
      setBusy(null)
    }
  }

  const disconnect = () => {
    clearStoredGoogleDriveSession()
    setToken(null)
    setEmail(null)
    setFolder(null)
    setBackups([])
    setError(null)
  }

  const backupNow = async () => {
    if (!token || busy) return
    setBusy('backup')
    setError(null)
    try {
      await paintFrame()
      const targetFolder = folder ?? (await ensureRookmarkBackupFolder(token))
      if (!folder) setFolder(targetFolder)
      const bytes = db.backup()
      const file = await uploadRookmarkBackup(
        token,
        bytes,
        buildBackupFilename(),
        targetFolder.backupsId
      )
      setBackups((current) => [file, ...current.filter((item) => item.id !== file.id)])
      backupPager.setPage(1)
      showToast(
        isEs
          ? `Copia subida a Google Drive: ${file.name}`
          : `Backup uploaded to Google Drive: ${file.name}`,
        'success'
      )
    } catch (reason) {
      handleError(reason)
    } finally {
      setBusy(null)
    }
  }

  const restoreBackup = async (file: DriveBackupFile) => {
    if (!token || busy) return
    const ok = await confirm({
      title: isEs ? 'Restaurar copia de Google Drive' : 'Restore Google Drive backup',
      message: isEs
        ? `Se reemplazará la base local actual por "${file.name}". Los datos actuales se perderán si no has subido otra copia.`
        : `The current local database will be replaced by "${file.name}". Current data will be lost if you have not uploaded another backup.`,
      confirmLabel: isEs ? 'Restaurar' : 'Restore',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel',
      destructive: true
    })
    if (!ok) return
    setBusy('restore')
    setError(null)
    try {
      await paintFrame()
      const bytes = await downloadRookmarkBackup(token, file.id)
      if (!bytes.length) throw new Error('empty-backup')
      await db.restore(bytes)
      showToast(
        isEs ? 'Copia restaurada desde Google Drive.' : 'Backup restored from Google Drive.',
        'success'
      )
      refresh()
    } catch (reason) {
      handleError(reason)
    } finally {
      setBusy(null)
    }
  }

  const deleteBackup = async (file: DriveBackupFile) => {
    if (!token || busy) return
    const ok = await confirm({
      title: isEs ? 'Eliminar copia de Google Drive' : 'Delete Google Drive backup',
      message: isEs
        ? `Se eliminará permanentemente la copia "${file.name}" de Google Drive. Esta acción no se puede deshacer.`
        : `The backup "${file.name}" will be permanently deleted from Google Drive. This cannot be undone.`,
      confirmLabel: isEs ? 'Eliminar' : 'Delete',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel',
      destructive: true
    })
    if (!ok) return
    setBusy('delete')
    setError(null)
    try {
      await deleteRookmarkBackup(token, file.id)
      setBackups((current) => current.filter((item) => item.id !== file.id))
      showToast(
        isEs ? `Copia eliminada de Drive: ${file.name}` : `Backup deleted from Drive: ${file.name}`,
        'success'
      )
    } catch (reason) {
      handleError(reason)
    } finally {
      setBusy(null)
    }
  }

  const refreshBackups = async () => {
    if (!token || busy) return
    setBusy('list')
    setError(null)
    try {
      const targetFolder = folder ?? (await ensureRookmarkBackupFolder(token))
      if (!folder) setFolder(targetFolder)
      await loadBackups(token, targetFolder.backupsId)
    } catch (reason) {
      handleError(reason)
    } finally {
      setBusy(null)
    }
  }

  const busyLabel = (action: Exclude<BusyAction, null>) =>
    isEs
      ? action === 'connect'
        ? 'Conectando…'
        : action === 'backup'
          ? 'Subiendo copia…'
          : action === 'restore'
            ? 'Restaurando…'
            : action === 'delete'
              ? 'Eliminando…'
              : 'Actualizando…'
      : action === 'connect'
        ? 'Connecting…'
        : action === 'backup'
          ? 'Uploading backup…'
          : action === 'restore'
            ? 'Restoring…'
            : action === 'delete'
              ? 'Deleting…'
              : 'Refreshing…'

  return (
    <section className="settings-card settings-card--drive">
      <div className="settings-card__title">
        <Cloud size={20} />
        <div>
          <h2>Google Drive</h2>
          <p>
            {isEs
              ? 'Sube y restaura copias de tu base SQLite directamente desde el navegador. No hay servidor de Rookmark de por medio.'
              : 'Upload and restore SQLite backups directly from the browser. No Rookmark server is involved.'}
          </p>
        </div>
      </div>

      {editingClient || !clientId ? (
        <div className="drive-config">
          <label className="field">
            <span>{isEs ? 'Google OAuth Client ID' : 'Google OAuth Client ID'}</span>
            <input
              type="text"
              value={clientInput}
              onChange={(event) => setClientInput(event.target.value)}
              placeholder="1234567890-abcdef.apps.googleusercontent.com"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <div className="settings-actions">
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={saveClientId}
              disabled={!clientInput.trim()}
            >
              <CheckCircle2 size={15} />
              {isEs ? 'Guardar Client ID' : 'Save Client ID'}
            </button>
            {clientId ? (
              <button
                type="button"
                className="button button--ghost button--sm"
                onClick={() => {
                  setClientInput(clientId)
                  setEditingClient(false)
                }}
              >
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className={`drive-status ${connected ? 'is-connected' : ''}`}>
          <span className="drive-status__dot" />
          <div>
            <strong>{connected ? (isEs ? 'Conectado' : 'Connected') : isEs ? 'Sin conectar' : 'Not connected'}</strong>
            <small>
              {connected
                ? email ?? (isEs ? 'Cuenta de Google autorizada' : 'Authorized Google account')
                : isEs
                  ? 'Conecta tu cuenta para subir o restaurar copias.'
                  : 'Connect your account to upload or restore backups.'}
            </small>
            {connected && folder ? (
              <small className="drive-folder-link">
                <FolderOpen size={12} />
                <a href={folder.backupsUrl} target="_blank" rel="noreferrer">
                  Rookmark/Backups <ExternalLink size={11} />
                </a>
              </small>
            ) : null}
          </div>
          {connected ? (
            <button type="button" className="button button--ghost button--sm" onClick={disconnect}>
              <LogOut size={14} />
              {isEs ? 'Desconectar' : 'Disconnect'}
            </button>
          ) : (
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={connect}
              disabled={busy !== null}
            >
              {busy === 'connect' ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <Cloud size={15} />
              )}
              {busy === 'connect'
                ? busyLabel('connect')
                : isEs
                  ? 'Conectar con Google'
                  : 'Connect Google'}
            </button>
          )}
        </div>
      )}

      {clientId ? (
        <div className="settings-actions">
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={backupNow}
            disabled={!connected || busy !== null}
          >
            {busy === 'backup' ? <LoaderCircle size={15} className="spin" /> : <CloudUpload size={15} />}
            {busy === 'backup' ? busyLabel('backup') : isEs ? 'Subir copia a Drive' : 'Upload backup to Drive'}
          </button>
          <button
            type="button"
            className="button button--outline button--sm"
            onClick={() => backups[0] && void restoreBackup(backups[0])}
            disabled={!connected || busy !== null || backups.length === 0}
          >
            {busy === 'restore' ? <LoaderCircle size={15} className="spin" /> : <CloudDownload size={15} />}
            {busy === 'restore'
              ? busyLabel('restore')
              : isEs
                ? 'Restaurar última copia'
                : 'Restore latest backup'}
          </button>
          <button
            type="button"
            className="button button--ghost button--sm"
            onClick={refreshBackups}
            disabled={!connected || busy !== null}
          >
            {busy === 'list' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
            {busy === 'list' ? busyLabel('list') : isEs ? 'Actualizar lista' : 'Refresh list'}
          </button>
          {connected && folder ? (
            <a
              className="button button--ghost button--sm"
              href={folder.backupsUrl}
              target="_blank"
              rel="noreferrer"
            >
              <FolderOpen size={15} />
              {isEs ? 'Abrir carpeta' : 'Open folder'}
            </a>
          ) : null}
          <button
            type="button"
            className="button button--ghost button--sm"
            onClick={() => {
              setClientInput(clientId)
              setEditingClient(true)
            }}
            disabled={busy !== null}
          >
            {isEs ? 'Cambiar Client ID' : 'Change Client ID'}
          </button>
        </div>
      ) : null}

      {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}

      {connected && backups.length ? (
        <>
          <ul className="drive-backups">
            {backupPager.pagedItems.map((file) => (
              <li className="drive-backup-row" key={file.id}>
                <div className="drive-backup-row__meta">
                  <strong>{file.name}</strong>
                  <small>
                    {new Date(file.modifiedTime).toLocaleString(locale, {
                      dateStyle: 'medium',
                      timeStyle: 'short'
                    })}{' '}
                    · {formatBytes(file.size)}
                  </small>
                </div>
                <div className="drive-backup-row__actions">
                  <button
                    type="button"
                    className="button button--outline button--xs"
                    onClick={() => void restoreBackup(file)}
                    disabled={busy !== null}
                  >
                    <CloudDownload size={13} />
                    {isEs ? 'Restaurar' : 'Restore'}
                  </button>
                  <button
                    type="button"
                    className="button button--danger-ghost button--xs"
                    onClick={() => void deleteBackup(file)}
                    disabled={busy !== null}
                  >
                    {busy === 'delete' ? (
                      <LoaderCircle size={13} className="spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                    {isEs ? 'Eliminar' : 'Delete'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            page={backupPager.page}
            totalPages={backupPager.totalPages}
            totalItems={backupPager.totalItems}
            pageSize={backupPager.pageSize}
            onPageChange={backupPager.setPage}
            onPageSizeChange={backupPager.setPageSize}
            pageSizeOptions={[5, 10, 20]}
          />
        </>
      ) : connected && busy !== 'list' ? (
        <p className="drive-empty">
          {isEs
            ? 'Todavía no hay copias en Drive. Sube la primera cuando quieras.'
            : 'There are no backups in Drive yet. Upload the first one whenever you want.'}
        </p>
      ) : null}

      <p className="drive-note">
        <ShieldCheck size={14} />
        <span>
          {isEs
            ? 'Rookmark solo puede ver los archivos que crea con el permiso drive.file. El resto de tu Drive permanece privado.'
            : 'Rookmark can only see files it creates with the drive.file permission. The rest of your Drive stays private.'}
        </span>
      </p>

      <details className="drive-help">
        <summary>{isEs ? 'Cómo configurar Google Drive' : 'How to set up Google Drive'}</summary>
        <ol>
          <li>
            {isEs
              ? 'Crea un proyecto y habilita la Google Drive API en Google Cloud.'
              : 'Create a project and enable the Google Drive API in Google Cloud.'}
          </li>
          <li>
            {isEs
              ? 'Crea un OAuth Client ID de tipo "Aplicación web".'
              : 'Create an OAuth Client ID of type "Web application".'}
          </li>
          <li>
            {isEs
              ? 'Añade https://rookmark.app y http://localhost:5173 como orígenes autorizados de JavaScript.'
              : 'Add https://rookmark.app and http://localhost:5173 as authorized JavaScript origins.'}
          </li>
          <li>
            {isEs
              ? 'Pega el Client ID aquí. No es un secreto; es el identificador público de la app.'
              : 'Paste the Client ID here. It is not a secret; it is the app’s public identifier.'}
          </li>
        </ol>
        <a
          className="text-link"
          href="https://console.cloud.google.com/apis/credentials"
          target="_blank"
          rel="noreferrer"
        >
          {isEs ? 'Abrir Google Cloud Console' : 'Open Google Cloud Console'}{' '}
          <ExternalLink size={13} />
        </a>
      </details>
    </section>
  )
}
