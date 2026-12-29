import * as XLSX from 'xlsx'
import type { ImportMetadata, ParsedPlayer, ParsedTournament } from '../types'
import { cleanText, extractYear, normalizeName, parseFloatOrNull, parseIntOrNull, playerId } from './utils'

type Field =
  | 'name'
  | 'fideId'
  | 'federation'
  | 'title'
  | 'sex'
  | 'birthYear'
  | 'club'
  | 'rank'
  | 'ratingUsed'
  | 'fideRating'
  | 'nationalRating'
  | 'points'
  | 'performance'
  | 'board'

const ALIASES: Record<Field, string[]> = {
  name: [
    'name',
    'player',
    'player name',
    'nombre',
    'nome',
    'nome do jogador',
    'joueur',
    'nom',
    'spieler',
    'name des spielers',
    'игрок',
    'имя',
    '选手',
    '選手',
    '名前',
    'اللاعب',
    'الاسم',
    'nombre del jugador',
    'nom du joueur',
    'nama pemain',
    'nama'
  ],
  fideId: [
    'fideid',
    'fide id',
    'fide-id',
    'fide no',
    'id fide',
    'id. fide',
    'fide',
    'fide number',
    'fide nr',
    'fide no.',
    'número fide',
    'numero fide',
    'identifiant fide',
    'fide-id.'
  ],
  federation: [
    'fed',
    'fed.',
    'federation',
    'federación',
    'federacao',
    'federação',
    'fédération',
    'verband',
    'land',
    'country',
    'país',
    'pais',
    'nation',
    'nazione',
    'фед',
    'страна'
  ],
  title: ['title', 'tit', 'tit.', 'título', 'titulo', 'titre', 'titel', 'титул', '称号', 'タイトル', 'اللقب'],
  sex: ['sex', 'sx', 'sexo', 'geschlecht', 'genre', 'm/f', 'пол', '性别', '性別', 'الجنس'],
  birthYear: [
    'brth',
    'birth',
    'birth year',
    'born',
    'b-day',
    'bday',
    'year of birth',
    'año nac',
    'ano nac',
    'año de nacimiento',
    'naissance',
    'année de naissance',
    'geb',
    'geburtsjahr',
    'год рождения',
    '出生年',
    '生年',
    'سنة الميلاد'
  ],
  club: [
    'club',
    'club/city',
    'club city',
    'club/ciudad',
    'club/ville',
    'verein',
    'equipe',
    'équipe',
    'team',
    'city',
    'ciudad',
    'clube',
    'club/cidade',
    'клуб',
    'город',
    '俱乐部',
    '城市',
    'النادي',
    'المدينة'
  ],
  rank: [
    'rank',
    'rk',
    'rk.',
    'rango',
    'clasificación',
    'clasificacion',
    'classificação',
    'classement',
    'platz',
    'rang',
    'место',
    '排名',
    '順位',
    'الترتيب',
    'pos',
    'pos.',
    'position',
    'no',
    'no.',
    'nº',
    'n°'
  ],
  ratingUsed: [
    'rtg',
    'rtg.',
    'rating',
    'elo',
    'rtng',
    'rating used',
    'elo usado',
    'classement elo',
    'wertung',
    'рейтинг',
    '等级分',
    'レーティング',
    'التصنيف'
  ],
  fideRating: [
    'rtgi',
    'rtg i',
    'fide rtg',
    'fide rating',
    'fide elo',
    'elo fide',
    'rtg fide',
    'rating fide',
    'standard rating',
    'fide-elo',
    'fide elo rating',
    'elo fide standard'
  ],
  nationalRating: [
    'rtgn',
    'rtg n',
    'national rtg',
    'national rating',
    'national elo',
    'elo nacional',
    'rtg nacional',
    'rating nacional',
    'classement national',
    'nationales elo',
    'национальный рейтинг'
  ],
  points: [
    'pts',
    'pts.',
    'points',
    'puntos',
    'pontos',
    'score',
    'punkte',
    'pkte',
    'pkt',
    'очки',
    '积分',
    '得点',
    'النقاط',
    'total'
  ],
  performance: [
    'rp',
    'rp.',
    'perf',
    'perf.',
    'performance',
    'performance rating',
    'rtg perf',
    'desempeño',
    'desempenho',
    'performance elo',
    'ergebnis',
    'перф',
    '表现分',
    'パフォーマンス',
    'الأداء'
  ],
  board: ['bo', 'bo.', 'board', 'brd', 'tablero', 'tab.', 'tableau', 'brett', 'доска', '台', 'طاولة']
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[^\p{L}\p{N}/.-]+/gu, ' ')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .trim()
}

const ALIAS_LOOKUP = new Map<string, Field>()
for (const [field, values] of Object.entries(ALIASES) as Array<[Field, string[]]>) {
  for (const value of values) ALIAS_LOOKUP.set(normalizeHeader(value), field)
}

function findHeaderRow(
  rows: unknown[][],
  chessResultsFormat = false
): { index: number; columns: Map<number, Field> } | null {
  const limit = Math.min(rows.length, 60)
  for (let index = 0; index < limit; index += 1) {
    const columns = new Map<number, Field>()
    const used = new Set<Field>()
    rows[index].forEach((cell, cellIndex) => {
      const field = ALIAS_LOOKUP.get(normalizeHeader(cell))
      if (field && !used.has(field)) {
        columns.set(cellIndex, field)
        used.add(field)
      }
    })
    if (
      used.has('name') &&
      (used.has('fideId') || used.has('federation') || used.has('ratingUsed') || used.has('points') || used.has('rank'))
    ) {
      const nameIndex = [...columns.entries()].find(([, field]) => field === 'name')?.[0]
      if (
        chessResultsFormat &&
        nameIndex !== undefined &&
        nameIndex > 0 &&
        !columns.has(nameIndex - 1) &&
        !normalizeHeader(rows[index][nameIndex - 1])
      ) {
        columns.set(nameIndex - 1, 'title')
        used.add('title')
      }
      return { index, columns }
    }
  }
  return null
}

function parsePlayerRow(row: unknown[], columns: Map<number, Field>, headerRow?: unknown[]): ParsedPlayer | null {
  const values: Partial<Record<Field, unknown>> = {}
  for (const [index, field] of columns) values[field] = row[index]

  const name = cleanText(values.name)
  if (!name || name.length < 2) return null
  const normalized = normalizeName(name)
  if (!normalized || ['name', 'player', 'nombre', 'nome'].includes(normalized)) return null
  if (/^\d+$/.test(normalized)) return null

  const federationRaw = cleanText(values.federation)
  const federation = federationRaw
    ? federationRaw
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 3)
        .toUpperCase() || null
    : null
  const title =
    cleanText(values.title)
      ?.toUpperCase()
      .replace(/[^A-Z]/g, '') || null
  const sexRaw = cleanText(values.sex)?.toLowerCase()
  const sex = sexRaw?.startsWith('f') || sexRaw === 'w' ? 'F' : sexRaw?.startsWith('m') ? 'M' : null
  const birthYear = extractYear(values.birthYear)

  const raw: Record<string, unknown> = Object.fromEntries(
    [...columns.entries()].map(([, field]) => [field, values[field] ?? null])
  )
  if (headerRow) {
    headerRow.forEach((cell, idx) => {
      if (columns.has(idx)) return
      const label = cleanText(cell)
      if (label && /^\d+\.?\s*rd$/i.test(label) && row[idx] !== undefined && row[idx] !== null && row[idx] !== '') {
        raw[label] = row[idx]
      }
    })
  }

  return {
    name,
    fideId: cleanText(values.fideId)?.replace(/\.0$/, '') ?? null,
    federation,
    title,
    sex,
    birthYear,
    club: cleanText(values.club),
    rank: parseIntOrNull(values.rank),
    ratingUsed: parseIntOrNull(values.ratingUsed),
    fideRating: parseIntOrNull(values.fideRating),
    nationalRating: parseIntOrNull(values.nationalRating),
    points: parseFloatOrNull(values.points),
    performance: parseIntOrNull(values.performance),
    board: parseIntOrNull(values.board),
    raw
  }
}

export function mergeTournamentPlayers(players: ParsedPlayer[]): ParsedPlayer[] {
  const groups = new Map<string, ParsedPlayer[]>()
  for (const player of players) {
    const key = normalizeName(player.name)
    const list = groups.get(key) ?? []
    list.push(player)
    groups.set(key, list)
  }
  const merged: ParsedPlayer[] = []
  for (const group of groups.values()) {
    const identified = group.filter((player) => player.fideId)
    const unidentified = group.filter((player) => !player.fideId)
    const birthYears = new Set(group.map((player) => player.birthYear).filter((year): year is number => year !== null))
    if (identified.length <= 1 && birthYears.size <= 1) {
      merged.push(group.reduce((accumulator, player) => mergePlayer(accumulator, player)))
    } else if (identified.length <= 1) {
      const groupedByYear = new Map<string, ParsedPlayer[]>()
      for (const player of group) {
        const key = String(player.birthYear ?? 'unknown')
        groupedByYear.set(key, [...(groupedByYear.get(key) ?? []), player])
      }
      for (const sameYear of groupedByYear.values()) {
        merged.push(sameYear.reduce((accumulator, player) => mergePlayer(accumulator, player)))
      }
    } else {
      merged.push(...identified)
      merged.push(...unidentified)
    }
  }
  return merged
}

function mergePlayer(existing: ParsedPlayer, incoming: ParsedPlayer): ParsedPlayer {
  const merged: ParsedPlayer = { ...existing }
  for (const key of Object.keys(incoming) as Array<keyof ParsedPlayer>) {
    if (key === 'raw') continue
    const value = incoming[key]
    if (value !== null && value !== undefined && (merged[key] === null || merged[key] === undefined)) {
      // TypeScript cannot narrow the assignment across the generic key safely.
      ;(merged as unknown as Record<string, unknown>)[key] = value
    }
  }
  if (incoming.rank !== null && (existing.rank === null || incoming.rank < existing.rank)) merged.rank = incoming.rank
  merged.raw = { ...existing.raw, ...incoming.raw }
  return merged
}

interface ChessResultsMetadata {
  name: string | null
  federation: string | null
  dateText: string | null
  sourceUrl: string | null
  sourceKey: string | null
  isChessResults: boolean
  round: number | null
  totalRounds: number | null
  isFinal: boolean
  lastSourceUpdate: string | null
  snapshotType: ParsedTournament['snapshotType']
}

function extractChessResultsMetadata(
  sheetNames: string[],
  sheetRowsMap: Map<string, unknown[][]>
): ChessResultsMetadata {
  const lines: string[] = []
  for (const sheetName of sheetNames) {
    const rows = sheetRowsMap.get(sheetName)
    if (!rows) continue
    // Chess-Results puts its tournament URL in the footer, which can be past
    // row 40 on large exports. Scan the beginning and the tail without walking
    // hundreds of player rows.
    const head = rows.slice(0, 40)
    const tail = rows.length > 40 ? rows.slice(-10) : []
    for (const row of [...head, ...tail]) {
      const first = cleanText(row[0])
      if (first) lines.push(first)
    }
  }

  const marker = lines.findIndex(
    (line) =>
      line.startsWith('From the Tournament-Database of Chess-Results') ||
      line.startsWith('De la Base de Datos de Torneos de Chess-Results') ||
      /chess-results\.com/i.test(line)
  )
  const isChessResults = marker >= 0
  let name: string | null = null
  if (marker >= 0) {
    for (const line of lines.slice(marker + 1, marker + 5)) {
      if (
        line.length > 2 &&
        !/^(organizer|organizador|federation|federaci[oó]n|tournament director|director del torneo|chief arbiter|[aá]rbitro principal|arbiter|[aá]rbitro|time control|control de tiempo|location|lugar|number of rounds|n[uú]mero de rondas|tournament type|tipo de torneo|rating calculation|c[aá]lculo de elo|fide-event-id|date|fecha|last update|[uú]ltima actualizaci[oó]n|player info|you find all details|encontrar[aá] todos los detalles)/i.test(
          line
        )
      ) {
        name = line
          .replace(/^[▄▀✨\s]+|[▄▀✨\s]+$/g, '')
          .replace(/\s{2,}/g, ' ')
          .trim()
        break
      }
    }
  }

  const federationLine = lines.find((line) => /^(Federation|Federaci[oó]n)\s*:/i.test(line))
  const federation =
    federationLine
      ?.match(/\(([^)]+)\)/)?.[1]
      ?.replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase() ?? null
  const dateLine = lines.find((line) => /^(Date|Fecha)\s*:/i.test(line))
  const dateMatches = dateLine?.match(/\d{4}[/.]\d{1,2}[/.]\d{1,2}/g) ?? []
  const lastUpdate =
    lines
      .find((line) => /^(Last update|[UÚ]ltima actualizaci[oó]n)\s*/i.test(line))
      ?.replace(/^(Last update|[UÚ]ltima actualizaci[oó]n)\s*:?\s*/i, '')
      .trim() ?? null
  const fallbackDmy = lastUpdate?.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/)
  const fallbackIsoDate = fallbackDmy
    ? `${fallbackDmy[3]}-${fallbackDmy[2].padStart(2, '0')}-${fallbackDmy[1].padStart(2, '0')}`
    : null
  const dateText = dateMatches.length
    ? dateMatches
        .map((value) => value.replace(/[/.]/g, '-'))
        .slice(0, 2)
        .join(' to ')
    : dateLine?.replace(/^(Date|Fecha)\s*:\s*/i, '').trim() || fallbackIsoDate
  const urlLine = lines.find((line) => /chess-results\.com\/tnr\d+\.aspx/i.test(line))
  const sourceUrl =
    urlLine?.match(/https?:\/\/chess-results\.com\/tnr\d+\.aspx[^\s]*/i)?.[0]?.replace(/&amp;/g, '&') ?? null
  const tournamentNumber = sourceUrl?.match(/tnr(\d+)\.aspx/i)?.[1] ?? null
  const sourceKey = tournamentNumber ? `chess-results-tnr-${tournamentNumber}` : null
  const totalRoundsLine = lines.find((line) => /^(Number of rounds|N[uú]mero de rondas)\s*:/i.test(line))
  const declaredRounds = parseIntOrNull(totalRoundsLine?.match(/:\s*(\d+)/)?.[1])
  const snapshotLine = lines.find(
    (line) =>
      /^(Starting rank|Ranking inicial)/i.test(line) ||
      /(Final Ranking|Clasificaci[oó]n Final)/i.test(line) ||
      /^(?:(?:Rank|Ranking)(?: list)? after|Clasificaci[oó]n(?: despu[eé]s)? de la ronda)\b/i.test(line) ||
      /^(?:Board[- ])?Pairings?.{0,20}\bRound\b/i.test(line) ||
      /^(?:Emparejamientos?).{0,20}\bRonda\b/i.test(line)
  )
  const isFinal = Boolean(snapshotLine && /(Final Ranking|Clasificaci[oó]n Final)/i.test(snapshotLine))
  let round: number | null = null
  if (snapshotLine && /^(Starting rank|Ranking inicial)/i.test(snapshotLine)) round = 0
  else if (snapshotLine) {
    round =
      parseIntOrNull(snapshotLine.match(/\b(?:after|round|ronda)\s+(\d+)/i)?.[1]) ??
      parseIntOrNull(snapshotLine.match(/despu[eé]s de\s+(\d+)\s+rondas?/i)?.[1])
  }
  const totalRounds = declaredRounds ?? (isFinal ? round : null)
  const snapshotType: ParsedTournament['snapshotType'] = !snapshotLine
    ? isChessResults
      ? 'details'
      : 'unknown'
    : isFinal
      ? 'final'
      : /^(Starting rank|Ranking inicial)/i.test(snapshotLine)
        ? 'starting'
        : /^(?:Ranking|Rank after|Clasificaci[oó]n)/i.test(snapshotLine)
          ? 'ranking'
          : 'pairings'

  return {
    name,
    federation,
    dateText,
    sourceUrl,
    sourceKey,
    isChessResults,
    round,
    totalRounds,
    isFinal,
    lastSourceUpdate: lastUpdate,
    snapshotType
  }
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer, metadata: ImportMetadata = {}): ParsedTournament {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  const byPlayer = new Map<string, ParsedPlayer>()
  const warnings: string[] = []
  let bestFederation: string | null = null
  const federationCounts = new Map<string, number>()
  const sheetRowsMap = new Map<string, unknown[][]>()

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    sheetRowsMap.set(
      sheetName,
      XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: null,
        raw: true,
        blankrows: false
      })
    )
  }

  const sourceMetadata = extractChessResultsMetadata(workbook.SheetNames, sheetRowsMap)

  for (const sheetName of workbook.SheetNames) {
    const rows = sheetRowsMap.get(sheetName)
    if (!rows) continue
    const header = findHeaderRow(rows, sourceMetadata.isChessResults)
    if (!header) continue

    let rowsAdded = 0
    for (let rowIndex = header.index + 1; rowIndex < rows.length; rowIndex += 1) {
      const player = parsePlayerRow(rows[rowIndex], header.columns, rows[header.index])
      if (!player) continue
      rowsAdded += 1
      const id = playerId(player.fideId, player.name, player.federation, player.birthYear)
      const previous = byPlayer.get(id)
      byPlayer.set(id, previous ? mergePlayer(previous, player) : player)
      if (player.federation) {
        federationCounts.set(player.federation, (federationCounts.get(player.federation) ?? 0) + 1)
      }
    }
    if (rowsAdded === 0) warnings.push(sheetName)
  }

  for (const [federation, count] of federationCounts) {
    if (!bestFederation || count > (federationCounts.get(bestFederation) ?? 0)) bestFederation = federation
  }

  const detectedName = sourceMetadata.name
  const fallback = metadata.name?.trim() || detectedName || 'Imported tournament'
  return {
    name: fallback,
    federation: bestFederation ?? sourceMetadata.federation,
    players: mergeTournamentPlayers([...byPlayer.values()]).sort((a, b) => (a.rank ?? 99999) - (b.rank ?? 99999)),
    sheetNames: workbook.SheetNames,
    warnings,
    detectedName,
    dateText: sourceMetadata.dateText,
    sourceUrl: sourceMetadata.sourceUrl,
    sourceKey: sourceMetadata.sourceKey,
    isChessResults: sourceMetadata.isChessResults,
    round: sourceMetadata.round,
    totalRounds: sourceMetadata.totalRounds,
    isFinal: sourceMetadata.isFinal,
    lastSourceUpdate: sourceMetadata.lastSourceUpdate,
    snapshotType: sourceMetadata.snapshotType
  }
}

export async function parseSpreadsheetFile(file: File, metadata: ImportMetadata = {}): Promise<ParsedTournament> {
  const buffer = await file.arrayBuffer()
  return parseSpreadsheetBuffer(buffer, metadata)
}
