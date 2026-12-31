import { ROOKMARK_PROXY_BASE } from './fide'
import type {
  LiveRoomPublicInfo,
  LiveRoomSnapshot,
  LiveSeatColor,
  LiveSeatRole,
  LiveServerMessage,
  SharedReviewAnalysis,
  LiveReviewVariation
} from './liveProtocol'
import type { BoardArrow } from '../components/Chessboard'

const SEAT_STORAGE_PREFIX = 'rookmark.live.seat.'
const DISPLAY_NAME_KEY = 'rookmark.live.display_name'
const PING_INTERVAL_MS = 8000
const MAX_RECONNECT_ATTEMPTS = 8

function wsBaseFromHttp(httpBase: string): string {
  const url = new URL(httpBase)
  if (url.protocol !== 'https:') {
    throw new Error('Rookmark Live requires an HTTPS proxy endpoint for secure WebSockets (wss://).')
  }
  return `wss://${url.host}${url.pathname.replace(/\/+$/, '')}`
}

export function getSavedDisplayName(): string {
  try {
    return localStorage.getItem(DISPLAY_NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveDisplayName(name: string): void {
  try {
    localStorage.setItem(DISPLAY_NAME_KEY, name.trim().slice(0, 48))
  } catch {
    // Ignore storage errors.
  }
}

export function getSavedSeatToken(roomCode: string): string | null {
  try {
    return sessionStorage.getItem(`${SEAT_STORAGE_PREFIX}${roomCode.toUpperCase()}`)
  } catch {
    return null
  }
}

export function saveSeatToken(roomCode: string, token: string): void {
  try {
    sessionStorage.setItem(`${SEAT_STORAGE_PREFIX}${roomCode.toUpperCase()}`, token)
  } catch {
    // Ignore storage errors.
  }
}

export interface CreateLiveRoomOptions {
  creatorName: string
  creatorSide: 'w' | 'b' | 'random'
  initialMinutes: number
  incrementSeconds: number
  unlimited: boolean
  initialFen?: string
  allowTakebacks: boolean
  allowSpectators: boolean
}

export interface CreateLiveRoomResult {
  roomCode: string
  seatToken: string
  role: LiveSeatColor
  state: LiveRoomSnapshot
}

export async function createLiveRoom(options: CreateLiveRoomOptions): Promise<CreateLiveRoomResult> {
  const res = await fetch(`${ROOKMARK_PROXY_BASE}/live/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      creatorName: options.creatorName,
      creatorSide: options.creatorSide,
      timeControl: {
        initialMinutes: options.initialMinutes,
        incrementSeconds: options.incrementSeconds,
        unlimited: options.unlimited
      },
      initialFen: options.initialFen || undefined,
      allowTakebacks: options.allowTakebacks,
      allowSpectators: options.allowSpectators
    }),
    signal: AbortSignal.timeout(15000)
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(String((body as { error?: string } | null)?.error ?? `live-create-http-${res.status}`))
  }
  const data = (await res.json()) as CreateLiveRoomResult
  saveSeatToken(data.roomCode, data.seatToken)
  return data
}

export async function fetchLiveRoomInfo(roomCode: string): Promise<LiveRoomPublicInfo> {
  const clean = roomCode.trim().toUpperCase()
  const res = await fetch(`${ROOKMARK_PROXY_BASE}/live/rooms/${encodeURIComponent(clean)}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000)
  })
  if (!res.ok) throw new Error(`live-info-http-${res.status}`)
  return (await res.json()) as LiveRoomPublicInfo
}

export type LiveConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed' | 'error'

export interface LiveConnectionCallbacks {
  onStatus?: (status: LiveConnectionStatus, detail?: string) => void
  onMessage?: (message: LiveServerMessage) => void
  onLatency?: (rttMs: number, serverClockOffsetMs: number) => void
}

export interface SendMovePayload {
  ply: number
  from: string
  to: string
  promotion?: string
  san: string
  uci: string
  fenAfter: string
  gameOver?: 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty_move'
}

export class LiveRoomConnection {
  private ws: WebSocket | null = null
  private closedManually = false
  private reconnectAttempts = 0
  private reconnectTimer: number | null = null
  private pingTimer: number | null = null
  private rttMs = 0
  private serverClockOffsetMs = 0

  constructor(
    private readonly roomCode: string,
    private readonly name: string,
    private readonly spectate: boolean,
    private readonly callbacks: LiveConnectionCallbacks
  ) {}

  connect(): void {
    this.closedManually = false
    this.openSocket(false)
  }

  disconnect(): void {
    this.closedManually = true
    this.clearTimers()
    if (this.ws) {
      try {
        this.ws.close(1000, 'client-leave')
      } catch {
        // Ignore close errors.
      }
      this.ws = null
    }
    this.callbacks.onStatus?.('closed')
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  private openSocket(isReconnect: boolean): void {
    this.clearTimers()
    if (this.closedManually) return

    this.callbacks.onStatus?.(isReconnect ? 'reconnecting' : 'connecting')

    const params = new URLSearchParams()
    const token = getSavedSeatToken(this.roomCode)
    if (token) params.set('token', token)
    if (this.name) params.set('name', this.name)
    if (this.spectate && !token) params.set('spectate', '1')

    const wsUrl = `${wsBaseFromHttp(ROOKMARK_PROXY_BASE)}/live/rooms/${encodeURIComponent(this.roomCode.toUpperCase())}/ws?${params.toString()}`
    let socket: WebSocket
    try {
      socket = new WebSocket(wsUrl)
    } catch (err) {
      this.callbacks.onStatus?.('error', err instanceof Error ? err.message : 'ws-open-failed')
      this.scheduleReconnect()
      return
    }
    this.ws = socket

    socket.onopen = () => {
      if (this.ws !== socket) return
      this.reconnectAttempts = 0
      this.callbacks.onStatus?.('connected')
      this.send({ type: 'ping', clientTs: Date.now() })
      this.pingTimer = window.setInterval(() => {
        if (this.ws === socket && socket.readyState === WebSocket.OPEN) {
          this.send({ type: 'ping', clientTs: Date.now() })
        }
      }, PING_INTERVAL_MS)
    }

    socket.onmessage = (event) => {
      if (this.ws !== socket || typeof event.data !== 'string') return
      let msg: LiveServerMessage
      try {
        msg = JSON.parse(event.data) as LiveServerMessage
      } catch {
        return
      }
      if (msg.type === 'pong') {
        const now = Date.now()
        const rtt = Math.max(0, now - msg.clientTs)
        const offset = msg.serverNow + rtt / 2 - now
        this.rttMs = this.rttMs === 0 ? rtt : Math.round(this.rttMs * 0.65 + rtt * 0.35)
        this.serverClockOffsetMs = Math.round(
          this.serverClockOffsetMs === 0 ? offset : this.serverClockOffsetMs * 0.6 + offset * 0.4
        )
        this.callbacks.onLatency?.(this.rttMs, this.serverClockOffsetMs)
        return
      }
      if (msg.type === 'seat_assigned' && msg.seatToken) {
        saveSeatToken(this.roomCode, msg.seatToken)
      }
      this.callbacks.onMessage?.(msg)
      if (msg.type === 'role_swapped') {
        // Reconnect seamlessly with our seatToken so the Durable Object re-tags the socket.
        try {
          socket.close(1000, 'role-swap-refresh')
        } catch {
          // Ignore close errors.
        }
      }
    }

    socket.onerror = () => {
      if (this.ws !== socket) return
      this.callbacks.onStatus?.('error')
    }

    socket.onclose = (ev) => {
      if (this.ws !== socket) return
      this.ws = null
      this.clearTimers()
      if (this.closedManually) {
        this.callbacks.onStatus?.('closed')
        return
      }
      if (ev.reason === 'role-swap-refresh') {
        window.setTimeout(() => this.openSocket(true), 80)
        return
      }
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (this.closedManually) return
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.callbacks.onStatus?.('error', 'reconnect-exhausted')
      return
    }
    this.reconnectAttempts += 1
    const delayMs = Math.min(8000, 400 * 2 ** (this.reconnectAttempts - 1))
    this.callbacks.onStatus?.('reconnecting')
    this.reconnectTimer = window.setTimeout(() => this.openSocket(true), delayMs)
  }

  private send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    try {
      this.ws.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  getLatency(): { rttMs: number; serverClockOffsetMs: number } {
    return { rttMs: this.rttMs, serverClockOffsetMs: this.serverClockOffsetMs }
  }

  sendMove(move: SendMovePayload): boolean {
    return this.send({ type: 'move', ...move })
  }

  sendChat(text: string, ref?: { movePly?: number; moveSan?: string }): boolean {
    return this.send({
      type: 'chat',
      text,
      ...(ref?.movePly !== undefined ? { movePly: ref.movePly } : {}),
      ...(ref?.moveSan ? { moveSan: ref.moveSan } : {})
    })
  }

  sendTyping(isTyping: boolean): void {
    this.send({ type: 'typing', isTyping })
  }

  resign(): boolean {
    return this.send({ type: 'resign' })
  }

  abort(): boolean {
    return this.send({ type: 'abort' })
  }

  claimTimeout(): boolean {
    return this.send({ type: 'claim_timeout' })
  }

  offerDraw(): boolean {
    return this.send({ type: 'offer_draw' })
  }

  respondDraw(accept: boolean): boolean {
    return this.send({ type: 'respond_draw', accept })
  }

  offerTakeback(): boolean {
    return this.send({ type: 'offer_takeback' })
  }

  respondTakeback(accept: boolean): boolean {
    return this.send({ type: 'respond_takeback', accept })
  }

  addTime(seconds: 15 | 60 | 300): boolean {
    return this.send({ type: 'add_time', seconds })
  }

  offerRematch(): boolean {
    return this.send({ type: 'offer_rematch' })
  }

  respondRematch(accept: boolean, swapColors = true): boolean {
    return this.send({ type: 'respond_rematch', accept, swapColors })
  }

  sendReviewPly(ply: number): boolean {
    return this.send({ type: 'review_ply', ply })
  }

  sendReviewVariation(variation: LiveReviewVariation | null): boolean {
    return this.send({ type: 'review_variation', variation })
  }

  sendReviewDraw(ply: number, arrows: BoardArrow[], squares: Record<string, string>, clearAll = false): boolean {
    return this.send({ type: 'review_draw', ply, arrows, squares, clearAll })
  }

  sendReviewAnalyzing(stage: string, percent: number | null): boolean {
    if (percent === null) {
      return this.send({ type: 'review_analyzing', done: true, percent: null })
    }
    return this.send({ type: 'review_analyzing', stage, percent })
  }

  sendReviewAnalysis(analysis: SharedReviewAnalysis): boolean {
    return this.send({ type: 'review_analysis', analysis })
  }
}

export function isSeatPlayer(role: LiveSeatRole | null): role is LiveSeatColor {
  return role === 'w' || role === 'b'
}
