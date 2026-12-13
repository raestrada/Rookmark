import { describe, expect, it } from 'vitest'
import { buildBackupFilename, buildBackupQuery } from './googleDrive'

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
})
