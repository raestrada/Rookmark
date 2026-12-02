#!/usr/bin/env node
/**
 * Exports every distinct FIDE ID from a Rookmark SQLite backup into
 * data/fide-ids.txt, the input used by build-fide-data.mjs.
 *
 * Usage: node scripts/export-fide-ids.mjs /path/to/rookmark.sqlite
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js')

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const input = process.argv[2]

if (!input) {
  console.error('Usage: node scripts/export-fide-ids.mjs /path/to/rookmark.sqlite')
  process.exit(1)
}

const SQL = await initSqlJs({
  locateFile: (file) => require.resolve(`sql.js/dist/${file}`)
})
const db = new SQL.Database(readFileSync(input))
const ids = new Set()
const stmt = db.prepare(
  `SELECT DISTINCT trim(fide_id) AS id FROM players
   WHERE fide_id IS NOT NULL AND trim(fide_id) <> ''`
)
while (stmt.step()) {
  const id = String(stmt.getAsObject().id ?? '').replace(/\D/g, '')
  if (/^\d{4,12}$/.test(id)) ids.add(id)
}
stmt.free()

const out = [...ids].sort()
mkdirSync(path.join(root, 'data'), { recursive: true })
const target = path.join(root, 'data/fide-ids.txt')
writeFileSync(target, `${out.join('\n')}\n`)
console.log(`${out.length} FIDE IDs -> ${target}`)
