import { describe, expect, it, vi } from 'vitest'
import {
  buildBackupFilename,
  buildBackupQuery,
  deleteRookmarkBackup,
  listRookmarkBackups
} from './googleDrive'

describe('google drive backup helpers', () => {
  it('builds a sortable sqlite backup filename', () => {
    expect(buildBackupFilename(new Date('2026-12-13T18:45:12.123Z'))).toBe(
      'rookmark-backup-2026-12-13-18-45-12.sqlite'
    )
  })

  it('only lists files tagged as Rookmark backups', () => {
    const query = buildBackupQuery()
    expect(query).toContain("appProperties has { key='rookmarkBackup' and value='1' }")
    expect(query).toContain('trashed=false')
  })

  it('scopes the backup list to the Rookmark Backups folder', () => {
    const query = buildBackupQuery('folder-123')
    expect(query).toContain("'folder-123' in parents")
    expect(query).toContain("appProperties has { key='rookmarkBackup' and value='1' }")
  })

  it('lists every Drive page when the folder has more than one page of backups', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        calls.push(url)
        const pageToken = new URL(url).searchParams.get('pageToken')
        if (!pageToken) {
          return new Response(
            JSON.stringify({
              files: [{ id: 'b1', name: 'one.sqlite', modifiedTime: '2026-12-22T10:00:00Z', size: '10' }],
              nextPageToken: 'page-2'
            }),
            { status: 200 }
          )
        }
        return new Response(
          JSON.stringify({
            files: [{ id: 'b2', name: 'two.sqlite', modifiedTime: '2026-12-21T10:00:00Z', size: '20' }]
          }),
          { status: 200 }
        )
      })
    )
    const files = await listRookmarkBackups(
      { accessToken: 'token', expiresAt: Date.now() + 60_000 },
      'folder-1'
    )
    expect(files.map((file) => file.id)).toEqual(['b1', 'b2'])
    expect(calls).toHaveLength(2)
    expect(calls[0]).toContain('pageSize=1000')
    expect(calls[1]).toContain('pageToken=page-2')
    vi.unstubAllGlobals()
  })

  it('deletes a backup with the Drive API', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return new Response(null, { status: 204 })
      })
    )
    await deleteRookmarkBackup(
      { accessToken: 'token-123', expiresAt: Date.now() + 60_000 },
      'file-abc'
    )
    expect(calls[0]?.url).toContain('/files/file-abc')
    expect(calls[0]?.init?.method).toBe('DELETE')
    expect(new Headers(calls[0]?.init?.headers).get('Authorization')).toBe('Bearer token-123')
    vi.unstubAllGlobals()
  })
})
