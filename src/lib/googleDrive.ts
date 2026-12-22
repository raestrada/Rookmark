const GOOGLE_IDENTITY_SCRIPT = 'https://accounts.google.com/gsi/client'
const DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files'
const DRIVE_UPLOAD_ENDPOINT = 'https://www.googleapis.com/upload/drive/v3/files'
const USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo'

export const GOOGLE_DRIVE_CLIENT_ID_KEY = 'rookmark.google_drive.client_id'
export const GOOGLE_DRIVE_SESSION_KEY = 'rookmark.google_drive.session.v1'
/** Public web OAuth client for rookmark.app. Safe to ship in the bundle. */
export const DEFAULT_GOOGLE_DRIVE_CLIENT_ID =
  '925447738867-phj3sikae9litdtflds8coddevhmfmad.apps.googleusercontent.com'
export const GOOGLE_DRIVE_SCOPES =
  'openid email profile https://www.googleapis.com/auth/drive.file'

export interface GoogleAccessToken {
  accessToken: string
  expiresAt: number
}

export interface StoredGoogleDriveSession {
  clientId: string
  accessToken: string
  expiresAt: number
  email: string | null
}

export function readStoredGoogleDriveSession(): StoredGoogleDriveSession | null {
  try {
    const raw = localStorage.getItem(GOOGLE_DRIVE_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredGoogleDriveSession>
    if (
      !parsed?.clientId ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt)
    ) {
      return null
    }
    return {
      clientId: parsed.clientId,
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      email: typeof parsed.email === 'string' ? parsed.email : null
    }
  } catch {
    return null
  }
}

export function writeStoredGoogleDriveSession(session: StoredGoogleDriveSession): void {
  try {
    localStorage.setItem(GOOGLE_DRIVE_SESSION_KEY, JSON.stringify(session))
  } catch {
    // Private contexts may disable storage; the in-memory session still works.
  }
}

export function clearStoredGoogleDriveSession(): void {
  try {
    localStorage.removeItem(GOOGLE_DRIVE_SESSION_KEY)
  } catch {
    // Ignore unavailable storage.
  }
}

export interface DriveBackupFile {
  id: string
  name: string
  modifiedTime: string
  size: number
}

export interface DriveBackupFolder {
  rootId: string
  backupsId: string
  backupsUrl: string
}

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder'

interface GoogleTokenResponse {
  access_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

interface GoogleTokenClient {
  requestAccessToken: (options?: { prompt?: string }) => void
}

interface GoogleOAuth2 {
  initTokenClient: (config: {
    client_id: string
    scope: string
    callback: (response: GoogleTokenResponse) => void
    error_callback?: (error: { type?: string; message?: string }) => void
  }) => GoogleTokenClient
  revoke?: (token: string, done?: () => void) => void
}

interface GoogleIdentity {
  accounts: {
    oauth2: GoogleOAuth2
  }
}

declare global {
  interface Window {
    google?: GoogleIdentity
  }
}

export class GoogleDriveAuthError extends Error {
  constructor() {
    super('google-drive-auth-expired')
    this.name = 'GoogleDriveAuthError'
  }
}

let identityPromise: Promise<void> | null = null

export function loadGoogleIdentityServices(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('google-identity-unavailable'))
  }
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  if (identityPromise) return identityPromise

  identityPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_IDENTITY_SCRIPT}"]`
    )
    const script = existing ?? document.createElement('script')
    script.src = GOOGLE_IDENTITY_SCRIPT
    script.async = true
    script.defer = true
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => reject(new Error('google-identity-load-failed')), {
      once: true
    })
    if (!existing) document.head.appendChild(script)
  })

  return identityPromise
}

export async function requestGoogleAccessToken(clientId: string): Promise<GoogleAccessToken> {
  // When the script was preloaded, avoid an extra await before opening the
  // popup: the browser needs the click gesture to still be active.
  if (!window.google?.accounts?.oauth2) await loadGoogleIdentityServices()
  const oauth2 = window.google?.accounts?.oauth2
  if (!oauth2) throw new Error('google-identity-unavailable')

  return new Promise<GoogleAccessToken>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPES,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description || response.error || 'google-drive-auth-failed'
            )
          )
          return
        }
        resolve({
          accessToken: response.access_token,
          expiresAt: Date.now() + Math.max(60, response.expires_in ?? 3600) * 1000
        })
      },
      error_callback: (error) => {
        reject(new Error(error?.message || error?.type || 'google-drive-auth-failed'))
      }
    })
    try {
      client.requestAccessToken({ prompt: '' })
    } catch (reason) {
      reject(reason instanceof Error ? reason : new Error('google-drive-auth-failed'))
    }
  })
}

export async function fetchGoogleAccountEmail(token: GoogleAccessToken): Promise<string | null> {
  const response = await fetch(USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${token.accessToken}` }
  })
  if (!response.ok) return null
  const data = (await response.json()) as { email?: string }
  return data.email ?? null
}

async function driveFetch(
  url: string,
  token: GoogleAccessToken,
  init?: RequestInit
): Promise<Response> {
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${token.accessToken}`)
  const response = await fetch(url, { ...init, headers })
  if (response.status === 401) throw new GoogleDriveAuthError()
  if (!response.ok) {
    let detail = ''
    try {
      detail = (await response.text()).slice(0, 240)
    } catch {
      // Ignore unreadable error bodies.
    }
    throw new Error(`google-drive-${response.status}${detail ? `: ${detail}` : ''}`)
  }
  return response
}

export function buildBackupFilename(date = new Date()): string {
  const stamp = date
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '-')
    .slice(0, 19)
  return `rookmark-backup-${stamp}.sqlite`
}

export function buildBackupQuery(folderId?: string): string {
  const parts = ["trashed=false", "appProperties has { key='rookmarkBackup' and value='1' }"]
  if (folderId) parts.push(`'${folderId}' in parents`)
  return parts.join(' and ')
}

async function findFolder(
  token: GoogleAccessToken,
  appProperty: string,
  parentId?: string
): Promise<{ id: string; name: string } | null> {
  const clauses = [
    'trashed=false',
    `mimeType='${DRIVE_FOLDER_MIME}'`,
    `appProperties has { key='rookmarkFolder' and value='${appProperty}' }`
  ]
  if (parentId) clauses.push(`'${parentId}' in parents`)
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    pageSize: '1',
    spaces: 'drive',
    fields: 'files(id,name)'
  })
  const response = await driveFetch(`${DRIVE_FILES_ENDPOINT}?${params.toString()}`, token)
  const data = (await response.json()) as { files?: Array<{ id?: string; name?: string }> }
  const file = data.files?.[0]
  return file?.id && file.name ? { id: file.id, name: file.name } : null
}

async function createFolder(
  token: GoogleAccessToken,
  name: string,
  appProperty: string,
  parentId?: string
): Promise<{ id: string; name: string }> {
  const response = await driveFetch(`${DRIVE_FILES_ENDPOINT}?fields=id,name`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      name,
      mimeType: DRIVE_FOLDER_MIME,
      appProperties: { rookmarkFolder: appProperty },
      ...(parentId ? { parents: [parentId] } : {})
    })
  })
  const data = (await response.json()) as { id?: string; name?: string }
  if (!data.id || !data.name) throw new Error('google-drive-folder-invalid-response')
  return { id: data.id, name: data.name }
}

/**
 * Creates (once) the visible folder structure:
 *   Rookmark/
 *     Backups/
 */
export async function ensureRookmarkBackupFolder(
  token: GoogleAccessToken
): Promise<DriveBackupFolder> {
  const root =
    (await findFolder(token, 'root')) ?? (await createFolder(token, 'Rookmark', 'root'))
  const backups =
    (await findFolder(token, 'backups', root.id)) ??
    (await createFolder(token, 'Backups', 'backups', root.id))
  return {
    rootId: root.id,
    backupsId: backups.id,
    backupsUrl: `https://drive.google.com/drive/folders/${backups.id}`
  }
}

export async function listRookmarkBackups(
  token: GoogleAccessToken,
  folderId?: string
): Promise<DriveBackupFile[]> {
  const files: DriveBackupFile[] = []
  let pageToken: string | null = null
  do {
    const params = new URLSearchParams({
      q: buildBackupQuery(folderId),
      orderBy: 'modifiedTime desc',
      pageSize: '1000',
      spaces: 'drive',
      fields: 'nextPageToken,files(id,name,modifiedTime,size)'
    })
    if (pageToken) params.set('pageToken', pageToken)
    const response = await driveFetch(`${DRIVE_FILES_ENDPOINT}?${params.toString()}`, token)
    const data = (await response.json()) as {
      files?: Array<{ id?: string; name?: string; modifiedTime?: string; size?: string }>
      nextPageToken?: string
    }
    for (const file of data.files ?? []) {
      if (!file.id || !file.name || !file.modifiedTime) continue
      files.push({
        id: file.id,
        name: file.name,
        modifiedTime: file.modifiedTime,
        size: Number(file.size ?? 0) || 0
      })
    }
    pageToken = data.nextPageToken ?? null
  } while (pageToken)
  return files
}

export async function deleteRookmarkBackup(
  token: GoogleAccessToken,
  fileId: string
): Promise<void> {
  await driveFetch(`${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}`, token, {
    method: 'DELETE'
  })
}

export async function uploadRookmarkBackup(
  token: GoogleAccessToken,
  bytes: Uint8Array,
  name = buildBackupFilename(),
  folderId?: string
): Promise<DriveBackupFile> {
  const metadata = JSON.stringify({
    name,
    mimeType: 'application/vnd.sqlite3',
    appProperties: { rookmarkBackup: '1' },
    ...(folderId ? { parents: [folderId] } : {})
  })
  // Resumable upload: the browser streams the SQLite file without building a
  // giant multipart body in memory, which matters for large PGN libraries.
  const session = await driveFetch(
    `${DRIVE_UPLOAD_ENDPOINT}?uploadType=resumable&fields=id,name,modifiedTime,size`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/vnd.sqlite3',
        'X-Upload-Content-Length': String(bytes.length)
      },
      body: metadata
    }
  )
  const uploadUrl = session.headers.get('Location')
  if (!uploadUrl) throw new Error('google-drive-upload-session-missing')

  const response = await driveFetch(uploadUrl, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/vnd.sqlite3' },
    body: bytes as BlobPart
  })
  const data = (await response.json()) as {
    id?: string
    name?: string
    modifiedTime?: string
    size?: string
  }
  if (!data.id || !data.name || !data.modifiedTime) {
    throw new Error('google-drive-upload-invalid-response')
  }
  return {
    id: data.id,
    name: data.name,
    modifiedTime: data.modifiedTime,
    size: Number(data.size ?? bytes.length) || bytes.length
  }
}

export async function downloadRookmarkBackup(
  token: GoogleAccessToken,
  fileId: string
): Promise<Uint8Array> {
  const response = await driveFetch(
    `${DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}?alt=media`,
    token
  )
  return new Uint8Array(await response.arrayBuffer())
}
