#!/usr/bin/env node
/**
 * Builds the D1 seed file for `fide_players` from FIDE's official monthly lists.
 *
 * Usage:
 *   node scripts/build-fide-data.mjs [--ids data/fide-ids.txt] [--out data/fide-data.sql]
 *                                    [--cache .cache]
 *
 * Requires the `unzip` binary. The lists are the same ones FIDE publishes at
 * https://ratings.fide.com/download/{standard,rapid,blitz}_rating_list.zip and
 * are authoritative (the profile page is not reachable from Cloudflare).
 *
 * FIDE blocks datacenter IPs, including GitHub Actions. Set FIDE_PROXY to the
 * rookmark-proxy base URL to download the ZIPs through the Worker instead.
 */
import { execFileSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { finished } from 'node:stream/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const idsPath = path.resolve(root, arg('ids', 'data/fide-ids.txt'))
const outPath = path.resolve(root, arg('out', 'data/fide-data.sql'))
const cacheDir = path.resolve(root, arg('cache', '.cache'))

const KINDS = ['standard', 'rapid', 'blitz']
const SOURCE = (kind) => `https://ratings.fide.com/download/${kind}_rating_list.zip`
const PROXY = process.env.FIDE_PROXY?.replace(/\/+$/, '')
const URL = (kind) => (PROXY ? `${PROXY}/proxy?url=${encodeURIComponent(SOURCE(kind))}` : SOURCE(kind))
const ZIP_TEXT = (kind) => `${kind}_rating_list.txt`

// Fixed-width columns of FIDE's rating list (header: ID Number / Name / Fed / ...).
const COL = {
  id: [0, 15],
  name: [15, 76],
  federation: [76, 80],
  sex: [80, 84],
  title: [84, 89],
  rating: [113, 119],
  birthYear: [126, 132]
}

function field(line, key) {
  const [start, end] = COL[key]
  return line.slice(start, end).trim()
}

function rating(line) {
  const raw = field(line, 'rating')
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

const ids = readFileSync(idsPath, 'utf8')
  .split(/\s+/)
  .map((value) => value.replace(/\D/g, ''))
  .filter((value) => /^\d{4,12}$/.test(value))

if (!ids.length) {
  console.error(`No FIDE IDs found in ${idsPath}`)
  process.exit(1)
}

mkdirSync(cacheDir, { recursive: true })
mkdirSync(path.dirname(outPath), { recursive: true })

const players = new Map(
  ids.map((id) => [
    id,
    { id, name: null, federation: null, title: null, birthYear: null, standard: null, rapid: null, blitz: null }
  ])
)

for (const kind of KINDS) {
  const zipPath = path.join(cacheDir, `${kind}_rating_list.zip`)
  if (!existsSync(zipPath)) {
    console.log(`download ${kind}...`)
    const res = await fetch(URL(kind), { headers: { 'User-Agent': 'Mozilla/5.0' } })
    if (!res.ok) throw new Error(`${kind}: HTTP ${res.status}`)
    await finished(Readable.fromWeb(res.body).pipe(createWriteStream(zipPath)))
  }
  console.log(`parse ${kind}...`)
  const text = execFileSync('unzip', ['-p', zipPath, ZIP_TEXT(kind)], { maxBuffer: 256 * 1024 * 1024 }).toString('utf8')
  let rows = 0
  for (const line of text.split('\n')) {
    if (line.length < 120 || line.startsWith('ID Number')) continue
    const id = field(line, 'id')
    const entry = players.get(id)
    if (!entry) continue
    entry[kind] = rating(line)
    entry.name ||= field(line, 'name') || null
    entry.federation ||= field(line, 'federation') || null
    entry.title ||= field(line, 'title') || null
    const birthYear = Number(field(line, 'birthYear'))
    if (!entry.birthYear && Number.isFinite(birthYear) && birthYear > 1900) entry.birthYear = birthYear
    rows += 1
  }
  console.log(`  matched ${rows} requested IDs in ${kind}`)
}

const updatedAt = new Date().toISOString()
const esc = (value) => (value == null ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`)
const lines = ['DELETE FROM fide_players;']
let rated = 0
for (const p of players.values()) {
  if (p.standard || p.rapid || p.blitz) rated += 1
  lines.push(
    `INSERT OR REPLACE INTO fide_players (id,name,federation,title,birth_year,standard,rapid,blitz,updated_at) VALUES (` +
      [
        esc(p.id),
        esc(p.name),
        esc(p.federation),
        esc(p.title),
        p.birthYear ?? 'NULL',
        p.standard ?? 'NULL',
        p.rapid ?? 'NULL',
        p.blitz ?? 'NULL',
        esc(updatedAt)
      ].join(',') +
      ');'
  )
}
writeFileSync(outPath, `${lines.join('\n')}\n`)
console.log(`\n${players.size} players (${rated} rated, ${players.size - rated} unrated) -> ${outPath}`)
