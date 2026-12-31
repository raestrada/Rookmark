/**
 * Durable Object powering a single Rookmark Live online chess room.
 *
 * Design principles:
 * - Zero permanent cloud storage: room state is deleted by alarm() after 3 hours
 *   of inactivity. Completed games live in each player's local browser SQLite DB.
 * - Hibernation WebSocket API: compatible with Cloudflare Workers Free Plan
 *   (`new_sqlite_classes = ["LiveRoom"]`).
 * - Security: constant-time seat token verification, per-socket message rate
 *   limiting, strict payload size caps, plain-text chat sanitization, and
 *   server-authoritative chess clocks.
 */

export interface DoStorage {
  get<T = unknown>(key: string): Promise<T | undefined>
  put<T = unknown>(key: string, value: T): Promise<void>
  deleteAll(): Promise<void>
  setAlarm(scheduledTime: number): Promise<void>
}

export interface DoState {
  storage: DoStorage
  acceptWebSocket(ws: WebSocket, tags?: string[]): void
  getWebSockets(tag?: string): WebSocket[]
  getTags(ws: WebSocket): string[]
}

export interface DurableObjectId {
  toString(): string
}

export interface DurableObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId
  get(id: DurableObjectId): DurableObjectStub
}

declare const WebSocketPair: {
  new (): { 0: WebSocket; 1: WebSocket }
}

const DEFAULT_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const IDLE_TTL_MS = 3 * 60 * 60 * 1000 // 3 hours
const MAX_CHAT_MESSAGES = 300
const MAX_CHAT_CHARS = 500
const MAX_SPECTATORS = 8
const MAX_MSG_BYTES = 64 * 1024
const MAX_ANALYSIS_MSG_BYTES = 512 * 1024
const MAX_MSGS_PER_WINDOW = 30
const RATE_WINDOW_MS = 10_000
const MIN_CHAT_INTERVAL_MS = 300
const MAX_NAME_LEN = 48
const MAX_ARROWS = 24
const MAX_SQUARES = 32
const ALLOWED_ADD_TIME_SECONDS = new Set([15, 60, 300])

export type SeatColor = 'w' | 'b'
export type RoomStatus = 'waiting' | 'playing' | 'finished'
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*'
export type TerminationReason =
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

interface TimeControlState {
  initialMs: number
  incrementMs: number
  unlimited: boolean
  label: string
}

interface SeatState {
  name: string
  token: string
  connected: boolean
  connectedAt: number
}

interface MoveRecord {
  ply: number
  uci: string
  san: string
  from: string
  to: string
  promotion?: string
  fenAfter: string
  color: SeatColor
  whiteMs: number
  blackMs: number
  spentMs: number
  timestamp: number
}

interface ChatMessage {
  id: string
  sender: SeatColor | 'system' | 'spectator'
  name: string
  text: string
  timestamp: number
  movePly?: number
  moveSan?: string
}

interface ReviewArrow {
  from: string
  to: string
  color: string
  opacity?: number
  width?: number
  owner?: SeatColor
}

interface ReviewVariation {
  basePly: number
  baseFen: string
  sans: string[]
  fens: string[]
  moves: Array<{ from: string; to: string }>
  step: number
  label?: string
}

interface ReviewState {
  ply: number
  leaderName: string | null
  variation: ReviewVariation | null
  annotations: {
    ply: number
    arrows: ReviewArrow[]
    squares: Record<string, { color: string; owner: SeatColor }>
  }
  sharedAnalysis: unknown | null
  analyzingBy: { name: string; stage: string; percent: number } | null
}

interface RoomState {
  roomCode: string
  createdAt: number
  updatedAt: number
  gameNumber: number
  status: RoomStatus
  initialFen: string
  timeControl: TimeControlState
  allowTakebacks: boolean
  allowSpectators: boolean
  white: SeatState | null
  black: SeatState | null
  turn: SeatColor
  whiteMs: number
  blackMs: number
  clockRunning: boolean
  lastClockAt: number | null
  moves: MoveRecord[]
  result: GameResult
  termination: TerminationReason
  drawOfferBy: SeatColor | null
  takebackOfferBy: SeatColor | null
  rematchOfferBy: SeatColor | null
  chat: ChatMessage[]
  review: ReviewState
}

interface SocketMeta {
  role: SeatColor | 'spectator'
  name: string
  sessionId: string
}

interface SocketRateEntry {
  hits: number[]
  lastChatAt: number
}

function emptyReview(): ReviewState {
  return {
    ply: 0,
    leaderName: null,
    variation: null,
    annotations: { ply: 0, arrows: [], squares: {} },
    sharedAnalysis: null,
    analyzingBy: null
  }
}

function cleanName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LEN)
  return cleaned || fallback
}

function cleanChatText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, MAX_CHAT_CHARS)
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function isValidSquare(sq: unknown): sq is string {
  return typeof sq === 'string' && /^[a-h][1-8]$/.test(sq)
}

function isValidColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)
}

function isValidFen(fen: string): boolean {
  if (!fen || fen.length > 140) return false
  const parts = fen.trim().split(/\s+/)
  if (parts.length < 2) return false
  const ranks = parts[0].split('/')
  if (ranks.length !== 8) return false
  for (const r of ranks) {
    if (!/^[1-8prnbqkPRNBQK]+$/.test(r)) return false
  }
  return parts[1] === 'w' || parts[1] === 'b'
}

function fenTurn(fen: string): SeatColor {
  return fen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w'
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  })
}

function toPublicSnapshot(state: RoomState) {
  const squaresFlat: Record<string, string> = {}
  for (const [sq, entry] of Object.entries(state.review.annotations.squares)) {
    squaresFlat[sq] = entry.color
  }
  return {
    roomCode: state.roomCode,
    serverNow: Date.now(),
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    gameNumber: state.gameNumber,
    status: state.status,
    initialFen: state.initialFen,
    timeControl: state.timeControl,
    allowTakebacks: state.allowTakebacks,
    allowSpectators: state.allowSpectators,
    white: state.white
      ? { name: state.white.name, connected: state.white.connected, connectedAt: state.white.connectedAt }
      : null,
    black: state.black
      ? { name: state.black.name, connected: state.black.connected, connectedAt: state.black.connectedAt }
      : null,
    turn: state.turn,
    whiteMs: state.whiteMs,
    blackMs: state.blackMs,
    clockRunning: state.clockRunning,
    lastClockAt: state.lastClockAt,
    moves: state.moves,
    result: state.result,
    termination: state.termination,
    drawOfferBy: state.drawOfferBy,
    takebackOfferBy: state.takebackOfferBy,
    rematchOfferBy: state.rematchOfferBy,
    chat: state.chat,
    review: {
      ply: state.review.ply,
      leaderName: state.review.leaderName,
      variation: state.review.variation,
      annotations: {
        ply: state.review.annotations.ply,
        arrows: state.review.annotations.arrows,
        squares: squaresFlat
      },
      sharedAnalysis: state.review.sharedAnalysis,
      analyzingBy: state.review.analyzingBy
    }
  }
}

function toPublicInfo(state: RoomState | null, roomCode: string) {
  if (!state) return { exists: false, roomCode }
  const openSeat: SeatColor | null = !state.white ? 'w' : !state.black ? 'b' : null
  return {
    exists: true,
    roomCode: state.roomCode,
    status: state.status,
    timeControl: state.timeControl,
    whiteName: state.white?.name ?? null,
    blackName: state.black?.name ?? null,
    openSeat,
    allowSpectators: state.allowSpectators,
    allowTakebacks: state.allowTakebacks,
    initialFen: state.initialFen,
    gameNumber: state.gameNumber
  }
}

function parseMetaFromTags(tags: string[]): SocketMeta | null {
  if (!tags.length) return null
  const roleTag = tags.find((t) => t.startsWith('role:'))
  const nameTag = tags.find((t) => t.startsWith('name:'))
  const sidTag = tags.find((t) => t.startsWith('sid:'))
  const roleRaw = roleTag?.slice(5)
  if (roleRaw !== 'w' && roleRaw !== 'b' && roleRaw !== 'spectator') return null
  return {
    role: roleRaw,
    name: nameTag ? decodeURIComponent(nameTag.slice(5)) : 'Player',
    sessionId: sidTag ? sidTag.slice(4) : ''
  }
}

function buildMetaTags(meta: SocketMeta): string[] {
  return [`role:${meta.role}`, `name:${encodeURIComponent(meta.name)}`, `sid:${meta.sessionId}`]
}

export class LiveRoom {
  private room: RoomState | null = null
  private loaded = false
  private rateLimits = new Map<string, SocketRateEntry>()

  constructor(private readonly ctx: DoState) {}

  private async loadRoom(): Promise<RoomState | null> {
    if (!this.loaded) {
      this.room = (await this.ctx.storage.get<RoomState>('room')) ?? null
      this.loaded = true
    }
    return this.room
  }

  private async saveRoom(state: RoomState): Promise<void> {
    state.updatedAt = Date.now()
    this.room = state
    this.loaded = true
    await this.ctx.storage.put('room', state)
    await this.ctx.storage.setAlarm(Date.now() + IDLE_TTL_MS)
  }

  private appendChat(state: RoomState, entry: Omit<ChatMessage, 'id' | 'timestamp'>): ChatMessage {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      ...entry
    }
    state.chat.push(msg)
    if (state.chat.length > MAX_CHAT_MESSAGES) {
      state.chat.splice(0, state.chat.length - MAX_CHAT_MESSAGES)
    }
    return msg
  }

  private broadcast(payload: unknown, excludeWs?: WebSocket): void {
    const raw = JSON.stringify(payload)
    for (const ws of this.ctx.getWebSockets()) {
      if (excludeWs && ws === excludeWs) continue
      try {
        ws.send(raw)
      } catch {
        // Ignore dead sockets; close handler cleans them up.
      }
    }
  }

  private sendTo(ws: WebSocket, payload: unknown): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // Ignore send failure on closing socket.
    }
  }

  private broadcastState(state: RoomState): void {
    this.broadcast({
      type: 'room_state',
      state: toPublicSnapshot(state),
      spectators: this.countSpectators()
    })
  }

  private broadcastReview(state: RoomState): void {
    const snap = toPublicSnapshot(state)
    this.broadcast({ type: 'review_state', review: snap.review })
  }

  private countSpectators(): number {
    return this.ctx.getWebSockets('role:spectator').length
  }

  private syncConnectedFlags(state: RoomState): boolean {
    const whiteSockets = this.ctx.getWebSockets('role:w')
    const blackSockets = this.ctx.getWebSockets('role:b')
    let changed = false
    if (state.white) {
      const conn = whiteSockets.length > 0
      if (state.white.connected !== conn) {
        state.white.connected = conn
        changed = true
      }
    }
    if (state.black) {
      const conn = blackSockets.length > 0
      if (state.black.connected !== conn) {
        state.black.connected = conn
        changed = true
      }
    }
    return changed
  }

  private checkSocketRate(sessionId: string, isChat: boolean): boolean {
    const now = Date.now()
    const entry = this.rateLimits.get(sessionId) ?? { hits: [], lastChatAt: 0 }
    entry.hits = entry.hits.filter((t) => now - t < RATE_WINDOW_MS)
    if (entry.hits.length >= MAX_MSGS_PER_WINDOW) {
      this.rateLimits.set(sessionId, entry)
      return false
    }
    if (isChat && now - entry.lastChatAt < MIN_CHAT_INTERVAL_MS) {
      this.rateLimits.set(sessionId, entry)
      return false
    }
    entry.hits.push(now)
    if (isChat) entry.lastChatAt = now
    this.rateLimits.set(sessionId, entry)
    if (this.rateLimits.size > 64) {
      for (const [key, val] of this.rateLimits) {
        if (!val.hits.length || now - val.hits[val.hits.length - 1] > RATE_WINDOW_MS) {
          this.rateLimits.delete(key)
        }
      }
    }
    return true
  }

  private finishGame(state: RoomState, result: GameResult, termination: TerminationReason, systemNote?: string): void {
    state.status = 'finished'
    state.result = result
    state.termination = termination
    state.clockRunning = false
    state.lastClockAt = null
    state.drawOfferBy = null
    state.takebackOfferBy = null
    state.review = {
      ...emptyReview(),
      ply: state.moves.length,
      annotations: { ply: state.moves.length, arrows: [], squares: {} }
    }
    if (systemNote) {
      this.appendChat(state, { sender: 'system', name: 'Rookmark', text: systemNote })
    }
  }

  private currentClocks(state: RoomState, now: number): { whiteMs: number; blackMs: number; elapsed: number } {
    if (!state.clockRunning || state.timeControl.unlimited || state.lastClockAt === null) {
      return { whiteMs: state.whiteMs, blackMs: state.blackMs, elapsed: 0 }
    }
    const elapsed = Math.max(0, now - state.lastClockAt)
    return {
      whiteMs: state.turn === 'w' ? Math.max(0, state.whiteMs - elapsed) : state.whiteMs,
      blackMs: state.turn === 'b' ? Math.max(0, state.blackMs - elapsed) : state.blackMs,
      elapsed
    }
  }

  async alarm(): Promise<void> {
    const state = await this.loadRoom()
    if (!state) {
      await this.ctx.storage.deleteAll()
      return
    }
    const activeSockets = this.ctx.getWebSockets()
    if (activeSockets.length > 0 && Date.now() - state.updatedAt < IDLE_TTL_MS) {
      await this.ctx.storage.setAlarm(Date.now() + IDLE_TTL_MS)
      return
    }
    for (const ws of activeSockets) {
      try {
        ws.close(1000, 'room-expired')
      } catch {
        // Ignore close errors.
      }
    }
    this.room = null
    this.loaded = false
    this.rateLimits.clear()
    await this.ctx.storage.deleteAll()
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'POST' && url.pathname === '/init') {
      const existing = await this.loadRoom()
      if (existing) {
        return jsonResp({ error: 'room-already-exists' }, 409)
      }
      let body: Record<string, unknown>
      try {
        body = (await request.json()) as Record<string, unknown>
      } catch {
        return jsonResp({ error: 'invalid-json' }, 400)
      }
      const roomCode = String(body.roomCode ?? '')
        .toUpperCase()
        .replace(/[^A-Z2-9]/g, '')
        .slice(0, 12)
      if (!/^[A-Z2-9]{8,12}$/.test(roomCode)) {
        return jsonResp({ error: 'invalid-room-code' }, 400)
      }
      const creatorName = cleanName(body.creatorName, 'Jugador 1')
      const rawSide = String(body.creatorSide ?? 'random')
      const creatorSide: SeatColor = rawSide === 'w' ? 'w' : rawSide === 'b' ? 'b' : Math.random() < 0.5 ? 'w' : 'b'

      const tcRaw = (body.timeControl ?? {}) as Record<string, unknown>
      const unlimited = Boolean(tcRaw.unlimited)
      const initialMinutesRaw = Number(tcRaw.initialMinutes ?? 5)
      const incrementSecondsRaw = Number(tcRaw.incrementSeconds ?? 3)
      const initialMinutes = Number.isFinite(initialMinutesRaw) ? Math.min(180, Math.max(0.25, initialMinutesRaw)) : 5
      const incrementSeconds = Number.isFinite(incrementSecondsRaw)
        ? Math.min(120, Math.max(0, Math.round(incrementSecondsRaw)))
        : 0
      const initialMs = unlimited ? 0 : Math.round(initialMinutes * 60 * 1000)
      const incrementMs = unlimited ? 0 : incrementSeconds * 1000
      const label = unlimited
        ? '∞'
        : `${Number.isInteger(initialMinutes) ? initialMinutes : initialMinutes.toFixed(1)}+${incrementSeconds}`

      const requestedFen = typeof body.initialFen === 'string' ? body.initialFen.trim() : ''
      const initialFen = requestedFen && isValidFen(requestedFen) ? requestedFen : DEFAULT_START_FEN

      const allowTakebacks = body.allowTakebacks !== false
      const allowSpectators = body.allowSpectators !== false
      const seatToken = crypto.randomUUID()
      const now = Date.now()
      const seat: SeatState = { name: creatorName, token: seatToken, connected: false, connectedAt: now }

      const state: RoomState = {
        roomCode,
        createdAt: now,
        updatedAt: now,
        gameNumber: 1,
        status: 'waiting',
        initialFen,
        timeControl: { initialMs, incrementMs, unlimited, label },
        allowTakebacks,
        allowSpectators,
        white: creatorSide === 'w' ? seat : null,
        black: creatorSide === 'b' ? seat : null,
        turn: fenTurn(initialFen),
        whiteMs: initialMs,
        blackMs: initialMs,
        clockRunning: false,
        lastClockAt: null,
        moves: [],
        result: '*',
        termination: null,
        drawOfferBy: null,
        takebackOfferBy: null,
        rematchOfferBy: null,
        chat: [
          {
            id: crypto.randomUUID(),
            sender: 'system',
            name: 'Rookmark',
            text: `Sala creada por ${creatorName}. Esperando oponente…`,
            timestamp: now
          }
        ],
        review: emptyReview()
      }

      await this.saveRoom(state)
      return jsonResp({
        roomCode,
        seatToken,
        role: creatorSide,
        state: toPublicSnapshot(state)
      })
    }

    if (request.method === 'GET' && url.pathname === '/info') {
      const state = await this.loadRoom()
      const code = url.searchParams.get('code') ?? state?.roomCode ?? ''
      return jsonResp(toPublicInfo(state, code))
    }

    if (request.method === 'GET' && url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return jsonResp({ error: 'upgrade-required' }, 426)
      }
      const state = await this.loadRoom()
      if (!state) {
        return jsonResp({ error: 'room-not-found' }, 404)
      }

      const token = (url.searchParams.get('token') ?? '').trim()
      const spectate = url.searchParams.get('spectate') === '1'
      const requestedName = cleanName(url.searchParams.get('name'), 'Jugador')

      let role: SeatColor | 'spectator' | null = null
      let assignedToken: string | null = null
      let displayName = requestedName
      let joinedNow = false

      if (token && state.white && constantTimeEqual(token, state.white.token)) {
        role = 'w'
        displayName = state.white.name
        state.white.connected = true
        state.white.connectedAt = Date.now()
      } else if (token && state.black && constantTimeEqual(token, state.black.token)) {
        role = 'b'
        displayName = state.black.name
        state.black.connected = true
        state.black.connectedAt = Date.now()
      } else if (!spectate && (!state.white || !state.black)) {
        const openSeat: SeatColor = !state.white ? 'w' : 'b'
        assignedToken = crypto.randomUUID()
        const newSeat: SeatState = {
          name: requestedName,
          token: assignedToken,
          connected: true,
          connectedAt: Date.now()
        }
        if (openSeat === 'w') state.white = newSeat
        else state.black = newSeat
        role = openSeat
        joinedNow = true
        if (state.white && state.black && state.status === 'waiting') {
          state.status = 'playing'
          this.appendChat(state, {
            sender: 'system',
            name: 'Rookmark',
            text: `${state.white.name} (Blancas) vs ${state.black.name} (Negras) · ¡Buena partida!`
          })
        }
      } else if (state.allowSpectators && this.countSpectators() < MAX_SPECTATORS) {
        role = 'spectator'
        displayName = cleanName(url.searchParams.get('name'), 'Espectador')
      } else {
        return jsonResp({ error: 'room-full' }, 403)
      }

      const pair = new WebSocketPair()
      const client = pair[0]
      const server = pair[1]
      const meta: SocketMeta = { role, name: displayName, sessionId: crypto.randomUUID() }
      this.ctx.acceptWebSocket(server, buildMetaTags(meta))

      await this.saveRoom(state)

      if (assignedToken) {
        this.sendTo(server, {
          type: 'seat_assigned',
          role,
          seatToken: assignedToken,
          name: displayName
        })
      } else {
        this.sendTo(server, {
          type: 'seat_assigned',
          role,
          seatToken: null,
          name: displayName
        })
      }

      this.sendTo(server, {
        type: 'room_state',
        state: toPublicSnapshot(state),
        spectators: this.countSpectators()
      })

      if (joinedNow) {
        this.broadcast(
          { type: 'room_state', state: toPublicSnapshot(state), spectators: this.countSpectators() },
          server
        )
      } else {
        this.broadcast(
          { type: 'presence', role, name: displayName, connected: true, spectators: this.countSpectators() },
          server
        )
      }

      return new Response(null, { status: 101, webSocket: client })
    }

    return jsonResp({ error: 'not-found' }, 404)
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return
    if (message.length > MAX_ANALYSIS_MSG_BYTES) {
      this.sendTo(ws, { type: 'error', message: 'payload-too-large' })
      return
    }

    const meta = parseMetaFromTags(this.ctx.getTags(ws))
    if (!meta) return

    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(message) as Record<string, unknown>
    } catch {
      return
    }
    const type = String(msg.type ?? '')

    if (type !== 'review_analysis' && message.length > MAX_MSG_BYTES) {
      this.sendTo(ws, { type: 'error', message: 'payload-too-large' })
      return
    }

    if (type === 'ping') {
      this.sendTo(ws, {
        type: 'pong',
        clientTs: Number(msg.clientTs ?? 0),
        serverNow: Date.now()
      })
      return
    }

    const isChat = type === 'chat'
    if (!this.checkSocketRate(meta.sessionId, isChat)) {
      if (isChat) this.sendTo(ws, { type: 'error', message: 'rate-limited' })
      return
    }

    const state = await this.loadRoom()
    if (!state) {
      this.sendTo(ws, { type: 'error', message: 'room-not-found' })
      return
    }

    const now = Date.now()
    const isPlayer = meta.role === 'w' || meta.role === 'b'

    if (type === 'typing') {
      if (!isPlayer) return
      this.broadcast({ type: 'typing', role: meta.role, name: meta.name, isTyping: Boolean(msg.isTyping) }, ws)
      return
    }

    if (type === 'chat') {
      if (meta.role === 'spectator' && !state.allowSpectators) return
      const text = cleanChatText(msg.text)
      if (!text) return
      const movePlyRaw = msg.movePly
      const movePly =
        typeof movePlyRaw === 'number' && Number.isInteger(movePlyRaw) && movePlyRaw >= 0 && movePlyRaw <= 500
          ? movePlyRaw
          : undefined
      const moveSan =
        typeof msg.moveSan === 'string' && msg.moveSan.trim().length <= 16 ? msg.moveSan.trim() : undefined
      const chatMsg = this.appendChat(state, {
        sender: meta.role,
        name: meta.name,
        text,
        ...(movePly !== undefined ? { movePly } : {}),
        ...(moveSan ? { moveSan } : {})
      })
      await this.saveRoom(state)
      this.broadcast({ type: 'chat_message', message: chatMsg })
      return
    }

    // All remaining actions require a seated player (White or Black).
    if (!isPlayer) {
      this.sendTo(ws, { type: 'error', message: 'spectator-read-only' })
      return
    }
    const role: SeatColor = meta.role

    if (type === 'move') {
      if (state.status !== 'playing') {
        this.sendTo(ws, { type: 'error', message: 'game-not-playing' })
        return
      }
      if (state.turn !== role) {
        this.sendTo(ws, { type: 'error', message: 'not-your-turn' })
        return
      }
      const expectedPly = state.moves.length + 1
      if (Number(msg.ply) !== expectedPly) {
        this.sendTo(ws, { type: 'room_state', state: toPublicSnapshot(state), spectators: this.countSpectators() })
        return
      }
      const from = String(msg.from ?? '')
      const to = String(msg.to ?? '')
      const san = String(msg.san ?? '')
        .trim()
        .slice(0, 16)
      const uci = String(msg.uci ?? '')
        .trim()
        .slice(0, 8)
      const fenAfter = String(msg.fenAfter ?? '').trim()
      const promotion = typeof msg.promotion === 'string' && /^[qrbn]$/.test(msg.promotion) ? msg.promotion : undefined
      if (!isValidSquare(from) || !isValidSquare(to) || !san || !uci || !isValidFen(fenAfter)) {
        this.sendTo(ws, { type: 'error', message: 'invalid-move' })
        return
      }

      const clocks = this.currentClocks(state, now)
      if (!state.timeControl.unlimited && state.clockRunning) {
        const moverRemaining = role === 'w' ? clocks.whiteMs : clocks.blackMs
        if (moverRemaining <= 0) {
          state.whiteMs = clocks.whiteMs
          state.blackMs = clocks.blackMs
          const res: GameResult = role === 'w' ? '0-1' : '1-0'
          this.finishGame(state, res, 'timeout', `Tiempo agotado (${role === 'w' ? 'Blancas' : 'Negras'}).`)
          await this.saveRoom(state)
          this.broadcastState(state)
          return
        }
      }

      const spentMs = state.clockRunning && !state.timeControl.unlimited ? clocks.elapsed : 0
      if (state.timeControl.unlimited) {
        state.whiteMs = 0
        state.blackMs = 0
      } else if (state.clockRunning) {
        state.whiteMs = role === 'w' ? clocks.whiteMs + state.timeControl.incrementMs : clocks.whiteMs
        state.blackMs = role === 'b' ? clocks.blackMs + state.timeControl.incrementMs : clocks.blackMs
      }

      const move: MoveRecord = {
        ply: expectedPly,
        uci,
        san,
        from,
        to,
        ...(promotion ? { promotion } : {}),
        fenAfter,
        color: role,
        whiteMs: state.whiteMs,
        blackMs: state.blackMs,
        spentMs,
        timestamp: now
      }
      state.moves.push(move)
      state.turn = role === 'w' ? 'b' : 'w'
      state.drawOfferBy = null
      state.takebackOfferBy = null

      if (!state.timeControl.unlimited) {
        // Start running clocks once the first move has been played (matches Lichess/Chess.com feel).
        state.clockRunning = true
        state.lastClockAt = now
      }

      const gameOver = typeof msg.gameOver === 'string' ? msg.gameOver : null
      if (
        gameOver === 'checkmate' ||
        gameOver === 'stalemate' ||
        gameOver === 'insufficient' ||
        gameOver === 'repetition' ||
        gameOver === 'fifty_move'
      ) {
        const res: GameResult = gameOver === 'checkmate' ? (role === 'w' ? '1-0' : '0-1') : '1/2-1/2'
        const note =
          gameOver === 'checkmate'
            ? `¡Jaque mate! Gana ${meta.name} (${res}).`
            : gameOver === 'stalemate'
              ? 'Tablas por ahogado.'
              : gameOver === 'insufficient'
                ? 'Tablas por material insuficiente.'
                : gameOver === 'repetition'
                  ? 'Tablas por triple repetición.'
                  : 'Tablas por regla de las 50 jugadas.'
        this.finishGame(state, res, gameOver, note)
      }

      await this.saveRoom(state)
      this.broadcast({
        type: 'move_applied',
        move,
        turn: state.turn,
        whiteMs: state.whiteMs,
        blackMs: state.blackMs,
        clockRunning: state.clockRunning,
        lastClockAt: state.lastClockAt,
        status: state.status,
        result: state.result,
        termination: state.termination,
        serverNow: now
      })
      if (state.status === 'finished') {
        this.broadcastState(state)
      }
      return
    }

    if (type === 'claim_timeout') {
      if (state.status !== 'playing' || state.timeControl.unlimited || !state.clockRunning) return
      const clocks = this.currentClocks(state, now)
      if (state.turn === 'w' && clocks.whiteMs <= 0) {
        state.whiteMs = 0
        state.blackMs = clocks.blackMs
        this.finishGame(state, '0-1', 'timeout', 'Tiempo agotado (Blancas).')
        await this.saveRoom(state)
        this.broadcastState(state)
      } else if (state.turn === 'b' && clocks.blackMs <= 0) {
        state.whiteMs = clocks.whiteMs
        state.blackMs = 0
        this.finishGame(state, '1-0', 'timeout', 'Tiempo agotado (Negras).')
        await this.saveRoom(state)
        this.broadcastState(state)
      }
      return
    }

    if (type === 'resign') {
      if (state.status !== 'playing') return
      const res: GameResult = role === 'w' ? '0-1' : '1-0'
      this.finishGame(state, res, 'resign', `${meta.name} abandonó la partida (${res}).`)
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'abort') {
      if (state.status !== 'playing' || state.moves.length >= 2) return
      this.finishGame(state, '*', 'aborted', `${meta.name} abortó la partida.`)
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'offer_draw') {
      if (state.status !== 'playing' || state.drawOfferBy === role) return
      state.drawOfferBy = role
      this.appendChat(state, { sender: 'system', name: 'Rookmark', text: `${meta.name} ofrece tablas.` })
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'respond_draw') {
      if (state.status !== 'playing' || !state.drawOfferBy || state.drawOfferBy === role) return
      if (msg.accept === true) {
        this.finishGame(state, '1/2-1/2', 'draw_agreement', 'Tablas por mutuo acuerdo.')
      } else {
        state.drawOfferBy = null
        this.appendChat(state, { sender: 'system', name: 'Rookmark', text: `${meta.name} rechazó las tablas.` })
      }
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'offer_takeback') {
      if (state.status !== 'playing' || !state.allowTakebacks || state.moves.length === 0) return
      if (state.takebackOfferBy === role) return
      state.takebackOfferBy = role
      this.appendChat(state, { sender: 'system', name: 'Rookmark', text: `${meta.name} solicita deshacer jugada.` })
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'respond_takeback') {
      if (state.status !== 'playing' || !state.takebackOfferBy || state.takebackOfferBy === role) return
      const requester = state.takebackOfferBy
      state.takebackOfferBy = null
      if (msg.accept === true && state.moves.length > 0) {
        const popCount = state.turn !== requester ? 1 : Math.min(2, state.moves.length)
        state.moves.splice(state.moves.length - popCount, popCount)
        const prev = state.moves[state.moves.length - 1]
        if (prev) {
          state.turn = prev.color === 'w' ? 'b' : 'w'
          state.whiteMs = prev.whiteMs
          state.blackMs = prev.blackMs
          if (!state.timeControl.unlimited) {
            state.clockRunning = true
            state.lastClockAt = now
          }
        } else {
          state.turn = fenTurn(state.initialFen)
          state.whiteMs = state.timeControl.initialMs
          state.blackMs = state.timeControl.initialMs
          state.clockRunning = false
          state.lastClockAt = null
        }
        state.drawOfferBy = null
        this.appendChat(state, {
          sender: 'system',
          name: 'Rookmark',
          text: `${meta.name} aceptó deshacer la jugada.`
        })
      } else {
        this.appendChat(state, {
          sender: 'system',
          name: 'Rookmark',
          text: `${meta.name} rechazó deshacer la jugada.`
        })
      }
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'add_time') {
      if (state.status !== 'playing' || state.timeControl.unlimited) return
      const seconds = Number(msg.seconds)
      if (!ALLOWED_ADD_TIME_SECONDS.has(seconds)) return
      const deltaMs = seconds * 1000
      if (role === 'w') state.blackMs += deltaMs
      else state.whiteMs += deltaMs
      this.appendChat(state, {
        sender: 'system',
        name: 'Rookmark',
        text: `${meta.name} añadió +${seconds}s al reloj del rival.`
      })
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'offer_rematch') {
      if (state.status !== 'finished') return
      state.rematchOfferBy = role
      this.appendChat(state, { sender: 'system', name: 'Rookmark', text: `${meta.name} propone una revancha.` })
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    if (type === 'respond_rematch') {
      if (state.status !== 'finished' || !state.rematchOfferBy || state.rematchOfferBy === role) return
      if (msg.accept === true) {
        const swap = msg.swapColors !== false
        if (swap) {
          const prevWhite = state.white
          state.white = state.black
          state.black = prevWhite
          // Update connected WebSocket role tags so future moves match swapped colors!
          for (const wsItem of this.ctx.getWebSockets()) {
            const itemMeta = parseMetaFromTags(this.ctx.getTags(wsItem))
            if (!itemMeta) continue
            if (itemMeta.role === 'w' || itemMeta.role === 'b') {
              const newRole: SeatColor = itemMeta.role === 'w' ? 'b' : 'w'
              this.sendTo(wsItem, { type: 'role_swapped', role: newRole })
              // Re-tag isn't possible on existing accepted WebSocket in Workers runtime;
              // client reconnects with its existing seatToken to refresh Hibernation tags seamlessly.
            }
          }
        }
        state.gameNumber += 1
        state.status = 'playing'
        state.turn = fenTurn(state.initialFen)
        state.whiteMs = state.timeControl.initialMs
        state.blackMs = state.timeControl.initialMs
        state.clockRunning = false
        state.lastClockAt = null
        state.moves = []
        state.result = '*'
        state.termination = null
        state.drawOfferBy = null
        state.takebackOfferBy = null
        state.rematchOfferBy = null
        state.review = emptyReview()
        this.appendChat(state, {
          sender: 'system',
          name: 'Rookmark',
          text: `Partida #${state.gameNumber} iniciada${swap ? ' (colores intercambiados)' : ''}.`
        })
      } else {
        state.rematchOfferBy = null
      }
      await this.saveRoom(state)
      this.broadcastState(state)
      return
    }

    // Collaborative post-game review handlers
    if (state.status === 'finished') {
      if (type === 'review_ply') {
        const ply = Number(msg.ply)
        if (!Number.isInteger(ply) || ply < 0 || ply > state.moves.length) return
        state.review.ply = ply
        state.review.variation = null
        state.review.leaderName = meta.name
        if (state.review.annotations.ply !== ply) {
          state.review.annotations = { ply, arrows: [], squares: {} }
        }
        await this.saveRoom(state)
        this.broadcastReview(state)
        return
      }

      if (type === 'review_variation') {
        const rawVar = msg.variation
        if (rawVar === null) {
          state.review.variation = null
          state.review.leaderName = meta.name
          await this.saveRoom(state)
          this.broadcastReview(state)
          return
        }
        if (!rawVar || typeof rawVar !== 'object') return
        const v = rawVar as Record<string, unknown>
        const basePly = Number(v.basePly)
        const baseFen = String(v.baseFen ?? '')
        const sans = Array.isArray(v.sans) ? v.sans.slice(0, 20).map((s) => String(s).slice(0, 16)) : []
        const fens = Array.isArray(v.fens) ? v.fens.slice(0, 21).map((f) => String(f).slice(0, 140)) : []
        const moves = Array.isArray(v.moves)
          ? v.moves
              .slice(0, 20)
              .filter(
                (m): m is { from: string; to: string } =>
                  Boolean(m) &&
                  typeof m === 'object' &&
                  isValidSquare((m as Record<string, unknown>).from) &&
                  isValidSquare((m as Record<string, unknown>).to)
              )
              .map((m) => ({ from: m.from, to: m.to }))
          : []
        const step = Number(v.step ?? 0)
        if (!Number.isInteger(basePly) || basePly < 0 || !isValidFen(baseFen) || !fens.every(isValidFen)) return
        state.review.variation = {
          basePly,
          baseFen,
          sans,
          fens,
          moves,
          step: Math.max(0, Math.min(sans.length, Number.isInteger(step) ? step : 0)),
          label: typeof v.label === 'string' ? v.label.slice(0, 32) : undefined
        }
        state.review.leaderName = meta.name
        await this.saveRoom(state)
        this.broadcastReview(state)
        return
      }

      if (type === 'review_draw') {
        const ply = Number(msg.ply)
        if (!Number.isInteger(ply) || ply < 0 || ply > state.moves.length) return
        if (msg.clearAll === true) {
          state.review.annotations = { ply, arrows: [], squares: {} }
          await this.saveRoom(state)
          this.broadcastReview(state)
          return
        }
        if (state.review.annotations.ply !== ply) {
          state.review.annotations = { ply, arrows: [], squares: {} }
        }
        const incomingArrows: ReviewArrow[] = Array.isArray(msg.arrows)
          ? msg.arrows
              .slice(0, MAX_ARROWS)
              .filter(
                (a): a is Record<string, unknown> =>
                  Boolean(a) &&
                  typeof a === 'object' &&
                  isValidSquare((a as Record<string, unknown>).from) &&
                  isValidSquare((a as Record<string, unknown>).to)
              )
              .map((a) => ({
                from: String(a.from),
                to: String(a.to),
                color: isValidColor(a.color) ? String(a.color) : '#2e9d68',
                opacity: typeof a.opacity === 'number' ? Math.max(0.2, Math.min(1, a.opacity)) : 0.86,
                width: typeof a.width === 'number' ? Math.max(6, Math.min(24, a.width)) : 14,
                owner: role
              }))
          : []
        const otherArrows = state.review.annotations.arrows.filter((a) => a.owner && a.owner !== role)
        state.review.annotations.arrows = [...otherArrows, ...incomingArrows].slice(-MAX_ARROWS)

        const nextSquares: Record<string, { color: string; owner: SeatColor }> = {}
        for (const [sq, entry] of Object.entries(state.review.annotations.squares)) {
          if (entry.owner !== role) nextSquares[sq] = entry
        }
        if (msg.squares && typeof msg.squares === 'object') {
          let count = Object.keys(nextSquares).length
          for (const [sq, color] of Object.entries(msg.squares as Record<string, unknown>)) {
            if (count >= MAX_SQUARES) break
            if (isValidSquare(sq) && isValidColor(color)) {
              nextSquares[sq] = { color, owner: role }
              count += 1
            }
          }
        }
        state.review.annotations.squares = nextSquares
        await this.saveRoom(state)
        this.broadcastReview(state)
        return
      }

      if (type === 'review_analyzing') {
        if (msg.done === true || msg.percent === null) {
          state.review.analyzingBy = null
        } else {
          state.review.analyzingBy = {
            name: meta.name,
            stage: String(msg.stage ?? 'stockfish').slice(0, 32),
            percent: Math.max(0, Math.min(100, Math.round(Number(msg.percent ?? 0))))
          }
        }
        await this.saveRoom(state)
        this.broadcastReview(state)
        return
      }

      if (type === 'review_analysis') {
        if (!msg.analysis || typeof msg.analysis !== 'object') return
        state.review.sharedAnalysis = msg.analysis
        state.review.analyzingBy = null
        this.appendChat(state, {
          sender: 'system',
          name: 'Rookmark',
          text: `${meta.name} compartió el análisis de Rookmark.`
        })
        await this.saveRoom(state)
        this.broadcastReview(state)
        this.broadcast({ type: 'chat_message', message: state.chat[state.chat.length - 1] })
        return
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const meta = parseMetaFromTags(this.ctx.getTags(ws))
    if (meta) this.rateLimits.delete(meta.sessionId)
    const state = await this.loadRoom()
    if (!state) return
    this.syncConnectedFlags(state)
    await this.saveRoom(state)
    if (meta) {
      this.broadcast({
        type: 'presence',
        role: meta.role,
        name: meta.name,
        connected: false,
        spectators: this.countSpectators()
      })
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws)
  }
}
