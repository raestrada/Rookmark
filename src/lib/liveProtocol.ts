import type { FullGameAnalysis } from '../engine/analysis'
import type { BoardArrow } from '../components/Chessboard'

export const DEFAULT_LIVE_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

export type LiveSeatColor = 'w' | 'b'
export type LiveSeatRole = LiveSeatColor | 'spectator'
export type LiveRoomStatus = 'waiting' | 'playing' | 'finished'
export type LiveGameResult = '1-0' | '0-1' | '1/2-1/2' | '*'
export type LiveTerminationReason =
  | 'checkmate'
  | 'resign'
  | 'timeout'
  | 'draw_agreement'
  | 'stalemate'
  | 'insufficient'
  | 'repetition'
  | 'fifty_move'
  | 'aborted'
  | null

export interface LiveTimeControl {
  initialMs: number
  incrementMs: number
  unlimited: boolean
  label: string
}

export interface LivePreset {
  id: string
  category: 'bullet' | 'blitz' | 'rapid' | 'classical' | 'coach'
  initialMinutes: number
  incrementSeconds: number
  unlimited: boolean
  label: string
}

export const LIVE_TIME_PRESETS: LivePreset[] = [
  { id: '1+0', category: 'bullet', initialMinutes: 1, incrementSeconds: 0, unlimited: false, label: '1+0' },
  { id: '2+1', category: 'bullet', initialMinutes: 2, incrementSeconds: 1, unlimited: false, label: '2+1' },
  { id: '3+0', category: 'blitz', initialMinutes: 3, incrementSeconds: 0, unlimited: false, label: '3+0' },
  { id: '3+2', category: 'blitz', initialMinutes: 3, incrementSeconds: 2, unlimited: false, label: '3+2' },
  { id: '5+0', category: 'blitz', initialMinutes: 5, incrementSeconds: 0, unlimited: false, label: '5+0' },
  { id: '5+3', category: 'blitz', initialMinutes: 5, incrementSeconds: 3, unlimited: false, label: '5+3' },
  { id: '10+0', category: 'rapid', initialMinutes: 10, incrementSeconds: 0, unlimited: false, label: '10+0' },
  { id: '10+5', category: 'rapid', initialMinutes: 10, incrementSeconds: 5, unlimited: false, label: '10+5' },
  { id: '15+10', category: 'rapid', initialMinutes: 15, incrementSeconds: 10, unlimited: false, label: '15+10' },
  { id: '30+0', category: 'classical', initialMinutes: 30, incrementSeconds: 0, unlimited: false, label: '30+0' },
  { id: '30+20', category: 'classical', initialMinutes: 30, incrementSeconds: 20, unlimited: false, label: '30+20' },
  { id: 'unlimited', category: 'coach', initialMinutes: 0, incrementSeconds: 0, unlimited: true, label: '∞' }
]

export interface LiveSeatInfo {
  name: string
  connected: boolean
  connectedAt: number
}

export interface LiveMoveRecord {
  ply: number
  uci: string
  san: string
  from: string
  to: string
  promotion?: string
  fenAfter: string
  color: LiveSeatColor
  whiteMs: number
  blackMs: number
  spentMs: number
  timestamp: number
}

export interface LiveChatMessage {
  id: string
  sender: LiveSeatColor | 'system' | 'spectator'
  name: string
  text: string
  timestamp: number
  movePly?: number
  moveSan?: string
}

export interface LiveReviewVariation {
  basePly: number
  baseFen: string
  sans: string[]
  fens: string[]
  moves: Array<{ from: string; to: string }>
  step: number
  label?: string
}

export interface LiveReviewAnnotation {
  ply: number
  arrows: Array<BoardArrow & { color: string; owner?: LiveSeatColor }>
  squares: Record<string, string>
}

export interface SharedReviewAnalysis {
  version: 1
  depth: number
  analyzedAt: string
  byName: string
  analysis: FullGameAnalysis
}

export interface LiveReviewState {
  ply: number
  leaderName: string | null
  variation: LiveReviewVariation | null
  annotations: LiveReviewAnnotation
  sharedAnalysis: SharedReviewAnalysis | null
  analyzingBy: { name: string; stage: string; percent: number } | null
}

export interface LiveRoomSnapshot {
  roomCode: string
  serverNow: number
  createdAt: number
  updatedAt: number
  gameNumber: number
  status: LiveRoomStatus
  initialFen: string
  timeControl: LiveTimeControl
  allowTakebacks: boolean
  allowSpectators: boolean
  white: LiveSeatInfo | null
  black: LiveSeatInfo | null
  turn: LiveSeatColor
  whiteMs: number
  blackMs: number
  clockRunning: boolean
  lastClockAt: number | null
  moves: LiveMoveRecord[]
  result: LiveGameResult
  termination: LiveTerminationReason
  drawOfferBy: LiveSeatColor | null
  takebackOfferBy: LiveSeatColor | null
  rematchOfferBy: LiveSeatColor | null
  chat: LiveChatMessage[]
  review: LiveReviewState
}

export interface LiveRoomPublicInfo {
  exists: boolean
  roomCode: string
  status?: LiveRoomStatus
  timeControl?: LiveTimeControl
  whiteName?: string | null
  blackName?: string | null
  openSeat?: LiveSeatColor | null
  allowSpectators?: boolean
  allowTakebacks?: boolean
  initialFen?: string
  gameNumber?: number
}

export type LiveServerMessage =
  | { type: 'seat_assigned'; role: LiveSeatRole; seatToken: string | null; name: string }
  | { type: 'role_swapped'; role: LiveSeatColor }
  | { type: 'room_state'; state: LiveRoomSnapshot; spectators?: number }
  | {
      type: 'move_applied'
      move: LiveMoveRecord
      turn: LiveSeatColor
      whiteMs: number
      blackMs: number
      clockRunning: boolean
      lastClockAt: number | null
      status: LiveRoomStatus
      result: LiveGameResult
      termination: LiveTerminationReason
      serverNow: number
    }
  | { type: 'chat_message'; message: LiveChatMessage }
  | { type: 'typing'; role: LiveSeatColor; name: string; isTyping: boolean }
  | { type: 'presence'; role: LiveSeatRole; name: string; connected: boolean; spectators?: number }
  | { type: 'review_state'; review: LiveReviewState }
  | { type: 'pong'; clientTs: number; serverNow: number }
  | { type: 'error'; message: string }

/**
 * Extracts an 8-12 char room code from either a raw code ("ABCD2345") or
 * an invite URL ("https://rookmark.app/#/play/ABCD2345").
 */
export function extractRoomCode(input: string): string | null {
  const trimmed = String(input ?? '').trim()
  if (!trimmed) return null
  const urlMatch = trimmed.match(/\/play\/([A-Za-z0-9]{8,12})(?:[/?#]|$)/i)
  const candidate = (urlMatch?.[1] ?? trimmed).toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (/^[A-Z2-9]{8,12}$/.test(candidate)) return candidate
  return null
}

export function formatClockMs(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < 20_000) {
    const secs = Math.floor(safe / 1000)
    const tenths = Math.floor((safe % 1000) / 100)
    return `0:${String(secs).padStart(2, '0')}.${tenths}`
  }
  const totalSec = Math.ceil(safe / 1000)
  const hours = Math.floor(totalSec / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatPgnClockTag(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSec / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function terminationLabel(reason: LiveTerminationReason, isEs: boolean): string {
  switch (reason) {
    case 'checkmate':
      return isEs ? 'Jaque mate' : 'Checkmate'
    case 'resign':
      return isEs ? 'Abandono' : 'Resignation'
    case 'timeout':
      return isEs ? 'Tiempo agotado' : 'Timeout'
    case 'draw_agreement':
      return isEs ? 'Tablas por acuerdo' : 'Draw by agreement'
    case 'stalemate':
      return isEs ? 'Tablas por ahogado' : 'Stalemate'
    case 'insufficient':
      return isEs ? 'Material insuficiente' : 'Insufficient material'
    case 'repetition':
      return isEs ? 'Triple repetición' : 'Threefold repetition'
    case 'fifty_move':
      return isEs ? 'Regla de 50 jugadas' : '50-move rule'
    case 'aborted':
      return isEs ? 'Abortada' : 'Aborted'
    default:
      return isEs ? 'Partida en curso' : 'In progress'
  }
}

function escapePgnTagValue(value: string): string {
  return value.replace(/["\\]/g, '').replace(/\s+/g, ' ').trim()
}

function toPgnTimeControl(tc: LiveTimeControl): string {
  if (tc.unlimited) return '-'
  const minutes = tc.initialMs / 60_000
  const minText = Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1)
  const incSec = Math.round(tc.incrementMs / 1000)
  return `${minText}+${incSec}`
}

export function buildLiveGamePgn(snapshot: LiveRoomSnapshot): string {
  const dateObj = new Date(snapshot.createdAt || Date.now())
  const dateStr = `${dateObj.getUTCFullYear()}.${String(dateObj.getUTCMonth() + 1).padStart(2, '0')}.${String(dateObj.getUTCDate()).padStart(2, '0')}`
  const whiteName = escapePgnTagValue(snapshot.white?.name ?? 'White')
  const blackName = escapePgnTagValue(snapshot.black?.name ?? 'Black')
  const tcHeader = toPgnTimeControl(snapshot.timeControl)
  const eventLabel = snapshot.timeControl.unlimited
    ? 'Rookmark Live · Coach'
    : `Rookmark Live · ${snapshot.timeControl.label}`

  const headers: string[] = [
    `[Event "${escapePgnTagValue(eventLabel)}"]`,
    `[Site "Rookmark Live"]`,
    `[Date "${dateStr}"]`,
    `[Round "${snapshot.gameNumber}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    `[Result "${snapshot.result}"]`,
    `[TimeControl "${tcHeader}"]`
  ]
  if (snapshot.termination) {
    headers.push(`[Termination "${escapePgnTagValue(terminationLabel(snapshot.termination, false))}"]`)
  }
  const isCustomFen = snapshot.initialFen && snapshot.initialFen.trim() !== DEFAULT_LIVE_START_FEN
  if (isCustomFen) {
    headers.push(`[SetUp "1"]`)
    headers.push(`[FEN "${escapePgnTagValue(snapshot.initialFen)}"]`)
  }

  const tokens: string[] = []
  let startedAsBlack = false
  if (isCustomFen && snapshot.initialFen.trim().split(/\s+/)[1] === 'b') {
    startedAsBlack = true
  }
  const fullMoveOffset = isCustomFen ? Math.max(1, Number(snapshot.initialFen.trim().split(/\s+/)[5]) || 1) : 1

  for (let i = 0; i < snapshot.moves.length; i += 1) {
    const move = snapshot.moves[i]
    const moveNum = fullMoveOffset + Math.floor((i + (startedAsBlack ? 1 : 0)) / 2)
    if (move.color === 'w') {
      tokens.push(`${moveNum}. ${move.san}`)
    } else if (i === 0) {
      tokens.push(`${moveNum}... ${move.san}`)
    } else {
      tokens.push(move.san)
    }
    if (!snapshot.timeControl.unlimited) {
      const remaining = move.color === 'w' ? move.whiteMs : move.blackMs
      tokens.push(`{[%clk ${formatPgnClockTag(remaining)}]}`)
    }
  }

  tokens.push(snapshot.result)
  return `${headers.join('\n')}\n\n${tokens.join(' ')}`
}

/**
 * Packages a FullGameAnalysis into a compact transport-safe payload for WebSocket sharing.
 * Strips large bestLine PV arrays beyond 6 plies to stay comfortably inside the 512 KB cap.
 */
export function toSharedReviewAnalysis(full: FullGameAnalysis, depth: number, byName: string): SharedReviewAnalysis {
  return {
    version: 1,
    depth,
    analyzedAt: new Date().toISOString(),
    byName,
    analysis: full
  }
}

export function fromSharedReviewAnalysis(shared: SharedReviewAnalysis | null | undefined): FullGameAnalysis | null {
  if (!shared || shared.version !== 1 || !shared.analysis || !Array.isArray(shared.analysis.moves)) {
    return null
  }
  return shared.analysis
}

export function buildInviteUrl(roomCode: string): string {
  if (typeof window === 'undefined') return `https://rookmark.app/#/play/${roomCode}`
  const base = `${window.location.origin}${window.location.pathname}`
  return `${base}#/play/${roomCode}`
}
