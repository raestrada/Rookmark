import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Chess, type Square } from 'chess.js'
import {
  ArrowLeft,
  BarChart3,
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Flag,
  FlipVertical2,
  Hand,
  Handshake,
  MessageSquareText,
  MousePointerClick,
  Plus,
  RotateCcw,
  Share2,
  Undo2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { Chessboard, EvaluationBar, type BoardArrow } from '../Chessboard'
import { MaterialAdvantage } from '../MaterialAdvantage'
import { FocusModeButton } from '../FocusModeButton'
import { useFocusMode } from '../../hooks/useFocusMode'
import { LiveClock } from './LiveClock'
import { LiveChatPanel } from './LiveChatPanel'
import { CollaborativeReviewPanel } from './CollaborativeReviewPanel'
import { PlayerPicker } from '../PlayerPicker'
import { useDatabase } from '../../contexts/DatabaseContext'
import { useLocale } from '../../contexts/LocaleContext'
import { useToast } from '../../contexts/ToastContext'
import {
  buildInviteUrl,
  buildLiveGamePgn,
  DEFAULT_LIVE_START_FEN,
  terminationLabel,
  type LiveChatMessage,
  type LiveReviewVariation,
  type LiveRoomSnapshot,
  type LiveSeatColor,
  type LiveSeatRole,
  type LiveServerMessage,
  type SharedReviewAnalysis
} from '../../lib/liveProtocol'
import { LiveRoomConnection, type LiveConnectionStatus } from '../../lib/liveClient'
import { isLiveSoundEnabled, playChessSound, setLiveSoundEnabled } from '../../lib/chessAudio'
import { parsePgnGames } from '../../lib/pgn'
import { detectOpening } from '../../engine/openings'
import { evaluationWhite, formatEvaluation, lineToWhite } from '../../engine/analysis'
import { materialFromFen } from '../../lib/material'
import { cx, normalizeName } from '../../lib/utils'
import type { EngineEvaluation, FollowedPlayer, MoveAnalysis } from '../../types'

interface LiveGameRoomProps {
  roomCode: string
  displayName: string
  spectate?: boolean
  initialMyPlayerId?: string
  initialRivalPlayerId?: string
  onLeave: () => void
}

function detectGameOver(
  chess: Chess
): 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty_move' | undefined {
  if (chess.isCheckmate()) return 'checkmate'
  if (chess.isStalemate()) return 'stalemate'
  if (chess.isInsufficientMaterial()) return 'insufficient'
  if (chess.isThreefoldRepetition()) return 'repetition'
  if (chess.isDraw()) return 'fifty_move'
  return undefined
}

export function LiveGameRoom({
  roomCode,
  displayName,
  spectate = false,
  initialMyPlayerId = '',
  initialRivalPlayerId = '',
  onLeave
}: LiveGameRoomProps) {
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const { focusMode, toggleFocusMode } = useFocusMode()
  const isEs = locale.startsWith('es')

  const connRef = useRef<LiveRoomConnection | null>(null)
  const [connStatus, setConnStatus] = useState<LiveConnectionStatus>('connecting')
  const [connError, setConnError] = useState<string | null>(null)
  const [rttMs, setRttMs] = useState<number>(0)
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0)
  const [myRole, setMyRole] = useState<LiveSeatRole | null>(null)
  const [snapshot, setSnapshot] = useState<LiveRoomSnapshot | null>(null)
  const [spectators, setSpectators] = useState(0)
  const [orientation, setOrientation] = useState<'white' | 'black'>('white')
  const [orientationManual, setOrientationManual] = useState(false)
  const [viewPly, setViewPly] = useState<number>(0)
  const [premove, setPremove] = useState<{ from: string; to: string; promotion?: string } | null>(null)
  const [dragEnabled, setDragEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rookmark.live.drag_enabled') !== '0'
    } catch {
      return true
    }
  })
  const [confirmMoveMode, setConfirmMoveMode] = useState(false)
  const [pendingConfirmMove, setPendingConfirmMove] = useState<{
    from: string
    to: string
    promotion?: string
    san: string
  } | null>(null)
  const [soundOn, setSoundOn] = useState(() => isLiveSoundEnabled())
  const [typingName, setTypingName] = useState<string | null>(null)
  const [sideTab, setSideTab] = useState<'moves' | 'chat' | 'review'>('chat')
  const [unreadChat, setUnreadChat] = useState(0)
  const [resignConfirm, setResignConfirm] = useState(false)
  const [syncEnabled, setSyncEnabled] = useState(true)
  const [localVariation, setLocalVariation] = useState<LiveReviewVariation | null>(null)
  const [drawColor, setDrawColor] = useState<string | null>(null)
  const [clearDrawSignal, setClearDrawSignal] = useState(0)
  const [liveEval, setLiveEval] = useState<EngineEvaluation | null>(null)
  const [showBestArrow, setShowBestArrow] = useState(true)
  const [bestArrowMove, setBestArrowMove] = useState<MoveAnalysis | null>(null)
  const [draftChatRef, setDraftChatRef] = useState<{ movePly: number; moveSan: string } | null>(null)
  const [savedGameId, setSavedGameId] = useState<string | null>(null)
  const [savedSessionId, setSavedSessionId] = useState<string | null>(null)
  const [postLinkOpen, setPostLinkOpen] = useState(false)
  const [postWhiteId, setPostWhiteId] = useState('')
  const [postBlackId, setPostBlackId] = useState('')
  const [newStudentName, setNewStudentName] = useState('')
  const [isNarrowViewport, setIsNarrowViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 919px)').matches : false
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(max-width: 919px)')
    const onChange = () => setIsNarrowViewport(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const typingClearRef = useRef<number | null>(null)
  const lastSavedKeyRef = useRef<string>('')
  const prevStatusRef = useRef<string | null>(null)
  const prevGameNumRef = useRef<number | null>(null)
  const premoveRef = useRef(premove)
  const sideTabRef = useRef(sideTab)
  const syncEnabledRef = useRef(syncEnabled)
  const myRoleRef = useRef(myRole)
  const snapshotRef = useRef(snapshot)

  premoveRef.current = premove
  sideTabRef.current = sideTab
  syncEnabledRef.current = syncEnabled
  myRoleRef.current = myRole
  snapshotRef.current = snapshot

  const followed = useMemo<FollowedPlayer[]>(() => db.listFollowing(), [db, revision])

  const isPlayer = myRole === 'w' || myRole === 'b'
  const myColor: LiveSeatColor | null = myRole === 'w' || myRole === 'b' ? myRole : null

  const livePgn = useMemo(() => (snapshot ? buildLiveGamePgn(snapshot) : ''), [snapshot])

  const tryExecuteMove = useCallback(
    (from: string, to: string, promotion?: string, skipConfirm = false): boolean => {
      const snap = snapshotRef.current
      const role = myRoleRef.current
      if (!snap || snap.status !== 'playing' || (role !== 'w' && role !== 'b')) return false
      if (snap.turn !== role) return false
      const currentFen = snap.moves.length > 0 ? snap.moves[snap.moves.length - 1].fenAfter : snap.initialFen
      try {
        const chess = new Chess(currentFen)
        const move = chess.move({ from: from as Square, to: to as Square, promotion })
        if (!move) return false
        if (confirmMoveMode && !skipConfirm) {
          setPendingConfirmMove({ from, to, promotion, san: move.san })
          return true
        }
        const gameOver = detectGameOver(chess)
        const uci = `${move.from}${move.to}${move.promotion ?? ''}`
        const sent = connRef.current?.sendMove({
          ply: snap.moves.length + 1,
          from: move.from,
          to: move.to,
          promotion: move.promotion,
          san: move.san,
          uci,
          fenAfter: chess.fen(),
          gameOver
        })
        if (!sent) return false
        setPendingConfirmMove(null)
        if (move.san.includes('#') || move.san.includes('+')) playChessSound('check')
        else if (move.promotion) playChessSound('promote')
        else if (move.flags.includes('k') || move.flags.includes('q')) playChessSound('castle')
        else if (move.captured) playChessSound('capture')
        else playChessSound('move')
        return true
      } catch {
        return false
      }
    },
    [confirmMoveMode]
  )

  // Handle incoming WebSocket messages
  const handleServerMessage = useCallback(
    (msg: LiveServerMessage) => {
      if (msg.type === 'seat_assigned') {
        setMyRole(msg.role)
        if (!orientationManual && (msg.role === 'w' || msg.role === 'b')) {
          setOrientation(msg.role === 'b' ? 'black' : 'white')
        }
        return
      }
      if (msg.type === 'role_swapped') {
        setMyRole(msg.role)
        setOrientation(msg.role === 'b' ? 'black' : 'white')
        setPremove(null)
        setPendingConfirmMove(null)
        return
      }
      if (msg.type === 'room_state') {
        const next = msg.state
        if (typeof msg.spectators === 'number') setSpectators(msg.spectators)
        if (prevStatusRef.current === 'waiting' && next.status === 'playing') {
          playChessSound('gameStart')
          showToast(isEs ? '¡Rival conectado! Empieza la partida.' : 'Opponent connected! Game started.', 'success')
        }
        if (prevGameNumRef.current !== null && next.gameNumber !== prevGameNumRef.current) {
          setSavedGameId(null)
          setSavedSessionId(null)
          lastSavedKeyRef.current = ''
          setPremove(null)
          setPendingConfirmMove(null)
          setResignConfirm(false)
          setSideTab('chat')
          setViewPly(0)
          playChessSound('gameStart')
        }
        if (prevStatusRef.current === 'playing' && next.status === 'finished') {
          playChessSound('gameEnd')
          setPremove(null)
          setPendingConfirmMove(null)
          setResignConfirm(false)
          setSideTab('review')
        }
        if (
          prevStatusRef.current === 'playing' &&
          ((next.drawOfferBy && next.drawOfferBy !== myRoleRef.current) ||
            (next.takebackOfferBy && next.takebackOfferBy !== myRoleRef.current))
        ) {
          playChessSound('offer')
        }
        prevStatusRef.current = next.status
        prevGameNumRef.current = next.gameNumber
        setSnapshot(next)
        if (next.status === 'finished' && syncEnabledRef.current) {
          setViewPly(next.review.ply)
        } else {
          setViewPly(next.moves.length)
        }
        return
      }
      if (msg.type === 'move_applied') {
        let shouldCheckPremove = false
        setSnapshot((prev) => {
          if (!prev) return prev
          const already = prev.moves.some((m) => m.ply === msg.move.ply)
          const moves = already ? prev.moves : [...prev.moves, msg.move]
          const next: LiveRoomSnapshot = {
            ...prev,
            moves,
            turn: msg.turn,
            whiteMs: msg.whiteMs,
            blackMs: msg.blackMs,
            clockRunning: msg.clockRunning,
            lastClockAt: msg.lastClockAt,
            status: msg.status,
            result: msg.result,
            termination: msg.termination,
            drawOfferBy: null,
            takebackOfferBy: null
          }
          if (!already && msg.move.color !== myRoleRef.current) {
            if (msg.move.san.includes('#') || msg.move.san.includes('+')) playChessSound('check')
            else if (msg.move.promotion) playChessSound('promote')
            else if (msg.move.san.startsWith('O-O')) playChessSound('castle')
            else if (msg.move.san.includes('x')) playChessSound('capture')
            else playChessSound('move')
            shouldCheckPremove = true
          }
          if (msg.status === 'finished') {
            prevStatusRef.current = 'finished'
            playChessSound('gameEnd')
            setSideTab('review')
          }
          return next
        })
        setViewPly(msg.move.ply)
        if (shouldCheckPremove && premoveRef.current && msg.status === 'playing') {
          const queued = premoveRef.current
          setPremove(null)
          window.setTimeout(() => {
            tryExecuteMove(queued.from, queued.to, queued.promotion, true)
          }, 40)
        }
        return
      }
      if (msg.type === 'chat_message') {
        setSnapshot((prev) => {
          if (!prev) return prev
          if (prev.chat.some((c) => c.id === msg.message.id)) return prev
          return { ...prev, chat: [...prev.chat, msg.message].slice(-300) }
        })
        if (msg.message.sender !== 'system' && msg.message.sender !== myRoleRef.current) {
          playChessSound('chat')
          if (sideTabRef.current !== 'chat') {
            setUnreadChat((c) => c + 1)
          }
        }
        return
      }
      if (msg.type === 'typing') {
        if (typingClearRef.current !== null) window.clearTimeout(typingClearRef.current)
        if (msg.isTyping) {
          setTypingName(msg.name)
          typingClearRef.current = window.setTimeout(() => setTypingName(null), 2600)
        } else {
          setTypingName(null)
        }
        return
      }
      if (msg.type === 'presence') {
        if (typeof msg.spectators === 'number') setSpectators(msg.spectators)
        setSnapshot((prev) => {
          if (!prev) return prev
          const next = { ...prev }
          if (msg.role === 'w' && next.white) next.white = { ...next.white, connected: msg.connected }
          if (msg.role === 'b' && next.black) next.black = { ...next.black, connected: msg.connected }
          return next
        })
        return
      }
      if (msg.type === 'review_state') {
        setSnapshot((prev) => (prev ? { ...prev, review: msg.review } : prev))
        if (syncEnabledRef.current) {
          setViewPly(msg.review.ply)
        }
        return
      }
      if (msg.type === 'error') {
        if (msg.message === 'room-not-found') {
          setConnError(isEs ? 'La sala no existe o ya expiró.' : 'Room not found or expired.')
        } else if (msg.message === 'room-full') {
          setConnError(isEs ? 'La sala está llena.' : 'Room is full.')
        } else if (msg.message === 'rate-limited') {
          showToast(isEs ? 'Estás enviando mensajes demasiado rápido.' : 'Sending messages too fast.', 'info')
        }
      }
    },
    [isEs, orientationManual, showToast, tryExecuteMove]
  )

  useEffect(() => {
    const conn = new LiveRoomConnection(roomCode, displayName || (isEs ? 'Jugador' : 'Player'), spectate, {
      onStatus: (status, detail) => {
        setConnStatus(status)
        if (detail === 'reconnect-exhausted') {
          setConnError(isEs ? 'No se pudo reconectar con la sala.' : 'Could not reconnect to the room.')
        }
      },
      onMessage: handleServerMessage,
      onLatency: (rtt, offset) => {
        setRttMs(rtt)
        setServerOffsetMs(offset)
      }
    })
    connRef.current = conn
    conn.connect()
    return () => {
      conn.disconnect()
      connRef.current = null
    }
  }, [roomCode, displayName, spectate, isEs, handleServerMessage])

  // Auto-save finished game into local SQLite database (with chat & auto player links!)
  useEffect(() => {
    if (!snapshot || snapshot.status !== 'finished' || snapshot.moves.length === 0) return
    const saveKey = `${snapshot.roomCode}-g${snapshot.gameNumber}-${snapshot.result}-${snapshot.moves.length}`
    if (lastSavedKeyRef.current === saveKey) return
    lastSavedKeyRef.current = saveKey

    const runSave = async () => {
      try {
        const pgn = buildLiveGamePgn(snapshot)
        const parsed = parsePgnGames(pgn).games[0]
        if (!parsed) return
        const saved = await db.saveGame(parsed, null)
        const whiteName = snapshot.white?.name ?? 'White'
        const blackName = snapshot.black?.name ?? 'Black'

        const guessByName = (name: string): string | null => {
          const norm = normalizeName(name)
          if (!norm) return null
          const found = followed.find((p) => normalizeName(p.name) === norm)
          return found?.id ?? null
        }

        let whitePlayerId: string | null = null
        let blackPlayerId: string | null = null
        if (myRole === 'w') {
          whitePlayerId = initialMyPlayerId || guessByName(whiteName)
          blackPlayerId = initialRivalPlayerId || guessByName(blackName)
        } else if (myRole === 'b') {
          blackPlayerId = initialMyPlayerId || guessByName(blackName)
          whitePlayerId = initialRivalPlayerId || guessByName(whiteName)
        } else {
          whitePlayerId = guessByName(whiteName)
          blackPlayerId = guessByName(blackName)
        }

        const session = await db.saveOnlineSession({
          gameId: saved.id,
          roomCode: snapshot.roomCode,
          gameNumber: snapshot.gameNumber,
          playedAt: new Date().toISOString(),
          whiteName,
          blackName,
          whitePlayerId,
          blackPlayerId,
          myColor: myRole === 'w' || myRole === 'b' ? myRole : null,
          result: snapshot.result,
          termination: snapshot.termination,
          timeControlLabel: snapshot.timeControl.label,
          unlimited: snapshot.timeControl.unlimited,
          initialFen: snapshot.initialFen !== DEFAULT_LIVE_START_FEN ? snapshot.initialFen : null,
          chat: snapshot.chat
        })
        setSavedGameId(saved.id)
        setSavedSessionId(session.id)
        setPostWhiteId(whitePlayerId ?? '')
        setPostBlackId(blackPlayerId ?? '')
        refresh()
        showToast(
          isEs ? 'Partida guardada automáticamente en tu SQLite local.' : 'Game auto-saved to your local SQLite.',
          'success'
        )
      } catch (err) {
        console.error(err)
      }
    }
    void runSave()
  }, [snapshot, db, followed, initialMyPlayerId, initialRivalPlayerId, myRole, isEs, refresh, showToast])

  // Keep saved chat transcript updated as players discuss during post-game review
  useEffect(() => {
    if (!savedSessionId || !snapshot || snapshot.status !== 'finished') return
    const timer = window.setTimeout(() => {
      void db.updateOnlineSessionChat(savedSessionId, snapshot.chat).catch(() => undefined)
    }, 600)
    return () => window.clearTimeout(timer)
  }, [db, savedSessionId, snapshot?.chat, snapshot?.status])

  // Keyboard navigation during review/inspection
  useEffect(() => {
    if (!snapshot) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        return
      }
      if (e.key.toLowerCase() === 'f') {
        setOrientationManual(true)
        setOrientation((o) => (o === 'white' ? 'black' : 'white'))
      }
      if (e.key === 'ArrowLeft') {
        const next = Math.max(0, viewPly - 1)
        setViewPly(next)
        if (snapshot.status === 'finished' && syncEnabled && isPlayer) connRef.current?.sendReviewPly(next)
      }
      if (e.key === 'ArrowRight') {
        const next = Math.min(snapshot.moves.length, viewPly + 1)
        setViewPly(next)
        if (snapshot.status === 'finished' && syncEnabled && isPlayer) connRef.current?.sendReviewPly(next)
      }
      if (e.key === 'Home') {
        setViewPly(0)
        if (snapshot.status === 'finished' && syncEnabled && isPlayer) connRef.current?.sendReviewPly(0)
      }
      if (e.key === 'End') {
        setViewPly(snapshot.moves.length)
        if (snapshot.status === 'finished' && syncEnabled && isPlayer)
          connRef.current?.sendReviewPly(snapshot.moves.length)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [snapshot, viewPly, syncEnabled, isPlayer])

  const activeVariation =
    snapshot?.status === 'finished' ? (syncEnabled ? snapshot.review.variation : localVariation) : null

  const displayedFen = useMemo(() => {
    if (!snapshot) return DEFAULT_LIVE_START_FEN
    if (activeVariation && activeVariation.fens[activeVariation.step]) {
      return activeVariation.fens[activeVariation.step]
    }
    if (viewPly <= 0) return snapshot.initialFen
    return snapshot.moves[viewPly - 1]?.fenAfter ?? snapshot.initialFen
  }, [snapshot, viewPly, activeVariation])

  const displayedLastMove = useMemo(() => {
    if (!snapshot) return null
    if (activeVariation && activeVariation.step > 0) {
      return activeVariation.moves[activeVariation.step - 1] ?? null
    }
    if (viewPly <= 0) return null
    const m = snapshot.moves[viewPly - 1]
    return m ? { from: m.from, to: m.to } : null
  }, [snapshot, viewPly, activeVariation])

  const isViewingLatest = Boolean(snapshot && viewPly === snapshot.moves.length && !activeVariation)

  const boardArrows = useMemo<BoardArrow[]>(() => {
    const list: BoardArrow[] = []
    if (snapshot?.status === 'finished' && syncEnabled && snapshot.review.annotations.ply === viewPly) {
      for (const a of snapshot.review.annotations.arrows) list.push(a)
    }
    if (
      snapshot?.status === 'finished' &&
      showBestArrow &&
      bestArrowMove?.bestMoveUci &&
      bestArrowMove.bestMoveUci.length >= 4 &&
      !activeVariation
    ) {
      list.push({
        from: bestArrowMove.bestMoveUci.slice(0, 2),
        to: bestArrowMove.bestMoveUci.slice(2, 4),
        color: '#2e9d68',
        opacity: 0.72,
        width: 14
      })
    }
    return list
  }, [snapshot, syncEnabled, viewPly, showBestArrow, bestArrowMove, activeVariation])

  const externalSquares = useMemo<Record<string, string>>(() => {
    if (snapshot?.status === 'finished' && syncEnabled && snapshot.review.annotations.ply === viewPly) {
      return snapshot.review.annotations.squares
    }
    return {}
  }, [snapshot, syncEnabled, viewPly])

  const opening = useMemo(() => {
    if (!snapshot || snapshot.moves.length === 0) return null
    return detectOpening(snapshot.moves.map((m) => m.san))
  }, [snapshot])

  const material = useMemo(() => materialFromFen(displayedFen), [displayedFen])

  const evalBarInfo = useMemo(() => {
    if (!liveEval?.lines?.length) return null
    const top = liveEval.lines[0]
    const sideToMove = displayedFen.split(' ')[1] === 'b' ? 'b' : 'w'
    const scoreWhite = lineToWhite(top, sideToMove)
    return { scoreWhite, label: formatEvaluation(evaluationWhite(liveEval, sideToMove)) }
  }, [liveEval, displayedFen])

  const jumpToPly = useCallback(
    (ply: number) => {
      if (!snapshot) return
      const clamped = Math.max(0, Math.min(snapshot.moves.length, ply))
      setViewPly(clamped)
      setLocalVariation(null)
      if (snapshot.status === 'finished' && syncEnabled && isPlayer) {
        connRef.current?.sendReviewPly(clamped)
      }
    },
    [snapshot, syncEnabled, isPlayer]
  )

  const handleSelectVariation = useCallback(
    (variation: LiveReviewVariation | null) => {
      if (syncEnabled && isPlayer) {
        connRef.current?.sendReviewVariation(variation)
      } else {
        setLocalVariation(variation)
      }
    },
    [syncEnabled, isPlayer]
  )

  const tryPlayReviewVariationMove = useCallback(
    (from: string, to: string, promotion?: string): boolean => {
      if (!snapshot || snapshot.status !== 'finished' || !isPlayer) return false
      try {
        const chess = new Chess(displayedFen)
        const move = chess.move({ from: from as Square, to: to as Square, promotion })
        if (!move) return false
        const base = activeVariation
        let nextVar: LiveReviewVariation
        if (base) {
          const sans = [...base.sans.slice(0, base.step), move.san]
          const fens = [...base.fens.slice(0, base.step + 1), chess.fen()]
          const moves = [...base.moves.slice(0, base.step), { from: move.from, to: move.to }]
          nextVar = {
            ...base,
            sans,
            fens,
            moves,
            step: sans.length
          }
        } else {
          nextVar = {
            basePly: viewPly,
            baseFen: displayedFen,
            sans: [move.san],
            fens: [displayedFen, chess.fen()],
            moves: [{ from: move.from, to: move.to }],
            step: 1,
            label: isEs ? 'Variante libre' : 'Free line'
          }
        }
        if (move.san.includes('#') || move.san.includes('+')) playChessSound('check')
        else if (move.promotion) playChessSound('promote')
        else if (move.flags.includes('k') || move.flags.includes('q')) playChessSound('castle')
        else if (move.captured) playChessSound('capture')
        else playChessSound('move')
        handleSelectVariation(nextVar)
        return true
      } catch {
        return false
      }
    },
    [snapshot, isPlayer, displayedFen, activeVariation, viewPly, isEs, handleSelectVariation]
  )

  const handleToggleSound = () => {
    const next = !soundOn
    setSoundOn(next)
    setLiveSoundEnabled(next)
  }

  const handleCopyInvite = async (kind: 'link' | 'code') => {
    const value = kind === 'link' ? buildInviteUrl(roomCode) : roomCode
    try {
      await navigator.clipboard.writeText(value)
      showToast(
        kind === 'link'
          ? isEs
            ? 'Enlace de invitación copiado.'
            : 'Invite link copied.'
          : isEs
            ? 'Código de sala copiado.'
            : 'Room code copied.',
        'success'
      )
    } catch {
      showToast(isEs ? 'No se pudo copiar.' : 'Could not copy.', 'error')
    }
  }

  const handleShareInvite = async () => {
    const url = buildInviteUrl(roomCode)
    const text = isEs
      ? `¡Juguemos una partida en Rookmark! Código: ${roomCode}\n${url}`
      : `Let's play chess on Rookmark! Room code: ${roomCode}\n${url}`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Rookmark Live', text, url })
        return
      } catch {
        // Fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(text)
      showToast(isEs ? 'Invitación copiada.' : 'Invite copied.', 'success')
    } catch {
      showToast(isEs ? 'No se pudo compartir.' : 'Could not share.', 'error')
    }
  }

  const handleUserDrawChange = useCallback(
    (draw: { arrows: BoardArrow[]; squares: Record<string, string> }) => {
      if (snapshot?.status === 'finished' && syncEnabled && isPlayer) {
        connRef.current?.sendReviewDraw(viewPly, draw.arrows, draw.squares, false)
      }
    },
    [snapshot?.status, syncEnabled, isPlayer, viewPly]
  )

  const handleClearDraw = useCallback(() => {
    setClearDrawSignal((n) => n + 1)
    if (snapshot?.status === 'finished' && syncEnabled && isPlayer) {
      connRef.current?.sendReviewDraw(viewPly, [], {}, true)
    }
  }, [snapshot?.status, syncEnabled, isPlayer, viewPly])

  const handleSavePostLinks = async () => {
    if (!savedSessionId) return
    await db.updateOnlineSessionPlayers(savedSessionId, {
      whitePlayerId: postWhiteId || null,
      blackPlayerId: postBlackId || null
    })
    setPostLinkOpen(false)
    refresh()
    showToast(isEs ? 'Jugadores actualizados en SQLite.' : 'Players updated in SQLite.', 'success')
  }

  const handleQuickCreateStudent = async (assignTo: 'w' | 'b') => {
    const clean = newStudentName.trim()
    if (!clean) return
    const created = await db.ensureLocalPlayer({ name: clean, follow: true })
    if (assignTo === 'w') setPostWhiteId(created.id)
    else setPostBlackId(created.id)
    setNewStudentName('')
    refresh()
  }

  const handleToggleDrag = () => {
    setDragEnabled((prev) => {
      const next = !prev
      try {
        localStorage.setItem('rookmark.live.drag_enabled', next ? '1' : '0')
      } catch {
        // Ignore storage errors.
      }
      return next
    })
  }

  if (connError) {
    return (
      <div className="live-surface live-error-card">
        <WifiOff size={28} />
        <h2>{connError}</h2>
        <button type="button" className="button button--primary" onClick={onLeave}>
          <ArrowLeft size={16} />
          {isEs ? 'Volver al lobby' : 'Back to lobby'}
        </button>
      </div>
    )
  }

  if (!snapshot) {
    return (
      <div className="live-surface live-error-card">
        <div className="spinner" />
        <p className="muted">{isEs ? `Conectando con la sala ${roomCode}…` : `Connecting to room ${roomCode}…`}</p>
      </div>
    )
  }

  const whiteName = snapshot.white?.name ?? (isEs ? 'Esperando…' : 'Waiting…')
  const blackName = snapshot.black?.name ?? (isEs ? 'Esperando…' : 'Waiting…')
  const topColor: LiveSeatColor = orientation === 'white' ? 'b' : 'w'
  const bottomColor: LiveSeatColor = orientation === 'white' ? 'w' : 'b'
  const partnerName = myRole === 'w' ? blackName : myRole === 'b' ? whiteName : isEs ? 'jugadores' : 'players'
  const myNameResolved = myRole === 'w' ? whiteName : myRole === 'b' ? blackName : displayName

  const renderSeatBar = (color: LiveSeatColor) => {
    const info = color === 'w' ? snapshot.white : snapshot.black
    const name = color === 'w' ? whiteName : blackName
    const active = snapshot.status === 'playing' && snapshot.turn === color && snapshot.clockRunning
    const baseMs = color === 'w' ? snapshot.whiteMs : snapshot.blackMs
    const isMe = myRole === color
    return (
      <div className={cx('live-seat-bar', active && 'is-turn', isMe && 'is-me')}>
        <div className="live-seat-bar__identity">
          <span
            className={cx('live-conn-dot', info?.connected ? 'is-online' : 'is-offline')}
            title={info?.connected ? (isEs ? 'Conectado' : 'Connected') : isEs ? 'Desconectado' : 'Disconnected'}
          />
          <span className={cx('live-piece-dot', color === 'w' ? 'live-piece-dot--w' : 'live-piece-dot--b')} />
          <strong>{name}</strong>
          {isMe ? <span className="live-pill">{isEs ? 'Tú' : 'You'}</span> : null}
          <MaterialAdvantage material={material} side={color} isEs={isEs} compact />
        </div>
        <div className="live-seat-bar__right">
          <LiveClock
            baseMs={baseMs}
            active={active}
            lastServerTickMs={snapshot.lastClockAt}
            serverOffsetMs={serverOffsetMs}
            unlimited={snapshot.timeControl.unlimited}
            isLocal={isMe}
            onFlag={() => connRef.current?.claimTimeout()}
            label={`${name} clock`}
          />
        </div>
      </div>
    )
  }

  const movePairs: Array<{ num: number; w?: (typeof snapshot.moves)[number]; b?: (typeof snapshot.moves)[number] }> = []
  for (let i = 0; i < snapshot.moves.length; i += 2) {
    movePairs.push({
      num: Math.floor(i / 2) + 1,
      w: snapshot.moves[i],
      b: snapshot.moves[i + 1]
    })
  }

  const incomingDraw = snapshot.status === 'playing' && snapshot.drawOfferBy && snapshot.drawOfferBy !== myRole
  const incomingTakeback =
    snapshot.status === 'playing' && snapshot.takebackOfferBy && snapshot.takebackOfferBy !== myRole
  const incomingRematch =
    snapshot.status === 'finished' && snapshot.rematchOfferBy && snapshot.rematchOfferBy !== myRole
  const outgoingDraw = snapshot.status === 'playing' && snapshot.drawOfferBy === myRole
  const outgoingTakeback = snapshot.status === 'playing' && snapshot.takebackOfferBy === myRole
  const outgoingRematch = snapshot.status === 'finished' && snapshot.rematchOfferBy === myRole
  const hasOfferDock = Boolean(pendingConfirmMove || incomingDraw || incomingTakeback || incomingRematch)
  const offerDockNode = hasOfferDock ? (
    <div className="live-offer-dock" role="region" aria-live="assertive">
      {pendingConfirmMove ? (
        <div className="live-offer-banner">
          <span>
            {isEs ? `Confirmar jugada: ${pendingConfirmMove.san}` : `Confirm move: ${pendingConfirmMove.san}`}
          </span>
          <div className="row-actions">
            <button
              type="button"
              className="button button--primary button--xs"
              onClick={() =>
                tryExecuteMove(pendingConfirmMove.from, pendingConfirmMove.to, pendingConfirmMove.promotion, true)
              }
            >
              <Check size={13} />
              {isEs ? 'Confirmar' : 'Confirm'}
            </button>
            <button
              type="button"
              className="button button--ghost button--xs"
              onClick={() => setPendingConfirmMove(null)}
            >
              <X size={13} />
              {isEs ? 'Cancelar' : 'Cancel'}
            </button>
          </div>
        </div>
      ) : null}

      {incomingDraw ? (
        <div className="live-offer-banner">
          <span>{isEs ? `${partnerName} ofrece tablas.` : `${partnerName} offers a draw.`}</span>
          <div className="row-actions">
            <button
              type="button"
              className="button button--primary button--xs"
              onClick={() => connRef.current?.respondDraw(true)}
            >
              {isEs ? 'Aceptar' : 'Accept'}
            </button>
            <button
              type="button"
              className="button button--outline button--xs"
              onClick={() => connRef.current?.respondDraw(false)}
            >
              {isEs ? 'Rechazar' : 'Decline'}
            </button>
          </div>
        </div>
      ) : null}

      {incomingTakeback ? (
        <div className="live-offer-banner">
          <span>{isEs ? `${partnerName} solicita deshacer jugada.` : `${partnerName} requests a takeback.`}</span>
          <div className="row-actions">
            <button
              type="button"
              className="button button--primary button--xs"
              onClick={() => connRef.current?.respondTakeback(true)}
            >
              {isEs ? 'Aceptar' : 'Accept'}
            </button>
            <button
              type="button"
              className="button button--outline button--xs"
              onClick={() => connRef.current?.respondTakeback(false)}
            >
              {isEs ? 'Rechazar' : 'Decline'}
            </button>
          </div>
        </div>
      ) : null}

      {incomingRematch ? (
        <div className="live-offer-banner is-rematch">
          <span>{isEs ? `${partnerName} quiere la revancha.` : `${partnerName} wants a rematch.`}</span>
          <div className="row-actions">
            <button
              type="button"
              className="button button--primary button--xs"
              onClick={() => connRef.current?.respondRematch(true, true)}
            >
              <RotateCcw size={13} />
              {isEs ? 'Aceptar (cambiar color)' : 'Accept (swap colors)'}
            </button>
            <button
              type="button"
              className="button button--outline button--xs"
              onClick={() => connRef.current?.respondRematch(false)}
            >
              {isEs ? 'No ahora' : 'Decline'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  ) : null

  const roomTimeControl =
    snapshot.timeControl.unlimited || snapshot.timeControl.initialMs >= 60 * 60_000
      ? 'standard'
      : snapshot.timeControl.initialMs <= 10 * 60_000
        ? 'blitz'
        : 'rapid'

  return (
    <div className={cx('live-room', focusMode && 'is-focus')}>
      <header className="live-room__topbar">
        <div className="live-room__topbar-left">
          <button type="button" className="button button--ghost button--sm" onClick={onLeave}>
            <ArrowLeft size={16} />
            <span>{isEs ? 'Lobby' : 'Lobby'}</span>
          </button>
          <div className="live-room__code-badge">
            <span>{roomCode}</span>
            <button
              type="button"
              className="live-icon-inline"
              onClick={() => void handleCopyInvite('code')}
              title={isEs ? 'Copiar código' : 'Copy code'}
            >
              <Copy size={13} />
            </button>
          </div>
          <span className="live-pill">{snapshot.timeControl.unlimited ? '∞ Coach' : snapshot.timeControl.label}</span>
          {snapshot.gameNumber > 1 ? <span className="live-pill">#{snapshot.gameNumber}</span> : null}
          {opening ? (
            <span className="live-opening-chip" title={opening.name}>
              {opening.eco} · {opening.name}
            </span>
          ) : null}
        </div>

        <div className="live-room__topbar-right">
          {spectators > 0 ? (
            <span className="live-pill" title={isEs ? 'Espectadores' : 'Spectators'}>
              <Users size={13} /> {spectators}
            </span>
          ) : null}
          <span
            className={cx('live-latency-pill', connStatus === 'connected' ? 'is-ok' : 'is-warn')}
            title={connStatus}
          >
            <Wifi size={13} />
            {connStatus === 'connected' ? `${rttMs} ms` : isEs ? 'Reconectando…' : 'Reconnecting…'}
          </span>
          <button
            type="button"
            className="icon-button"
            onClick={() => {
              setOrientationManual(true)
              setOrientation((o) => (o === 'white' ? 'black' : 'white'))
            }}
            aria-label={isEs ? 'Girar tablero' : 'Flip board'}
            title={isEs ? 'Girar tablero (F)' : 'Flip board (F)'}
          >
            <FlipVertical2 size={16} />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={handleToggleSound}
            aria-label={isEs ? 'Sonido' : 'Sound'}
            title={soundOn ? (isEs ? 'Silenciar' : 'Mute') : isEs ? 'Activar sonido' : 'Unmute'}
          >
            {soundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
          <FocusModeButton active={focusMode} onToggle={toggleFocusMode} isEs={isEs} />
        </div>
      </header>

      <div className={cx('live-arena', snapshot.status === 'waiting' && 'live-arena--waiting')}>
        <div className="live-arena__board-col">
          {renderSeatBar(topColor)}

          <div className="live-board-stage">
            {snapshot.status === 'finished' && evalBarInfo ? (
              <EvaluationBar scoreWhite={evalBarInfo.scoreWhite} label={evalBarInfo.label} orientation={orientation} />
            ) : null}
            <Chessboard
              fen={displayedFen}
              lastMove={displayedLastMove}
              arrows={boardArrows}
              externalSquares={externalSquares}
              orientation={orientation}
              onOrientationChange={(o) => {
                setOrientationManual(true)
                setOrientation(o)
              }}
              interactive={
                (snapshot.status === 'playing' && isPlayer && isViewingLatest) ||
                (snapshot.status === 'finished' && isPlayer && !drawColor)
              }
              playerColor={snapshot.status === 'playing' ? myColor : null}
              allowPremove={snapshot.status === 'playing' && isPlayer && isViewingLatest}
              premove={premove}
              onPremoveChange={setPremove}
              enableDrag={
                dragEnabled &&
                ((snapshot.status === 'playing' && isPlayer && isViewingLatest) ||
                  (snapshot.status === 'finished' && isPlayer && !drawColor))
              }
              drawColorOverride={snapshot.status === 'finished' ? drawColor : null}
              onUserDrawChange={handleUserDrawChange}
              clearDrawSignal={clearDrawSignal}
              onMove={(from, to, promotion) => {
                if (snapshot.status === 'playing') {
                  tryExecuteMove(from, to, promotion)
                } else if (snapshot.status === 'finished') {
                  tryPlayReviewVariationMove(from, to, promotion)
                }
              }}
            />
          </div>

          {renderSeatBar(bottomColor)}

          {snapshot.status !== 'waiting' ? (
            <div className="live-controls-bar">
              <div className="move-controls" style={{ marginTop: 0 }}>
                <button type="button" className="icon-button" onClick={() => jumpToPly(0)} disabled={viewPly === 0}>
                  <ChevronFirst size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => jumpToPly(viewPly - 1)}
                  disabled={viewPly === 0}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => jumpToPly(viewPly + 1)}
                  disabled={viewPly >= snapshot.moves.length}
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => jumpToPly(snapshot.moves.length)}
                  disabled={viewPly >= snapshot.moves.length}
                >
                  <ChevronLast size={16} />
                </button>
              </div>

              {snapshot.status === 'playing' && isPlayer ? (
                <div className="live-game-actions">
                  {snapshot.allowTakebacks && snapshot.moves.length > 0 ? (
                    <button
                      type="button"
                      className={cx('button button--xs', outgoingTakeback ? 'button--primary' : 'button--ghost')}
                      disabled={outgoingTakeback}
                      onClick={() => connRef.current?.offerTakeback()}
                      title={
                        outgoingTakeback
                          ? isEs
                            ? 'Solicitud de deshacer enviada'
                            : 'Takeback request sent'
                          : isEs
                            ? 'Pedir deshacer jugada'
                            : 'Request takeback'
                      }
                    >
                      <Undo2 size={14} />
                    </button>
                  ) : null}
                  {!snapshot.timeControl.unlimited ? (
                    <button
                      type="button"
                      className="button button--ghost button--xs"
                      onClick={() => connRef.current?.addTime(15)}
                      title={isEs ? 'Regalar +15s al rival' : 'Give +15s to opponent'}
                    >
                      <Plus size={13} />
                      <Clock3 size={12} />
                      15s
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={cx('button button--xs', !dragEnabled ? 'button--primary' : 'button--ghost')}
                    onClick={handleToggleDrag}
                    title={
                      dragEnabled
                        ? isEs
                          ? 'Clic o arrastrar (pulsa para solo clic)'
                          : 'Click or drag (click for click-only)'
                        : isEs
                          ? 'Solo clic activo (pulsa para permitir arrastrar)'
                          : 'Click-only active (click to allow drag)'
                    }
                    aria-pressed={!dragEnabled}
                  >
                    {dragEnabled ? <Hand size={13} /> : <MousePointerClick size={13} />}
                    <span className="live-hide-phone">
                      {dragEnabled ? (isEs ? 'Arrastrar' : 'Drag') : isEs ? 'Solo clic' : 'Click'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={cx('button button--xs', confirmMoveMode ? 'button--primary' : 'button--ghost')}
                    onClick={() => setConfirmMoveMode((v) => !v)}
                    title={isEs ? 'Confirmar jugada antes de enviar' : 'Confirm move before sending'}
                  >
                    <Check size={13} />
                  </button>
                  <button
                    type="button"
                    className={cx('button button--xs', outgoingDraw ? 'button--primary' : 'button--outline')}
                    disabled={outgoingDraw}
                    onClick={() => connRef.current?.offerDraw()}
                  >
                    <Handshake size={14} />
                    {outgoingDraw ? (isEs ? 'Tablas…' : 'Draw sent') : isEs ? 'Tablas' : 'Draw'}
                  </button>
                  {snapshot.moves.length < 2 ? (
                    <button
                      type="button"
                      className="button button--outline button--xs"
                      onClick={() => connRef.current?.abort()}
                    >
                      <X size={14} />
                      {isEs ? 'Abortar' : 'Abort'}
                    </button>
                  ) : resignConfirm ? (
                    <button
                      type="button"
                      className="button button--danger button--xs"
                      onClick={() => {
                        connRef.current?.resign()
                        setResignConfirm(false)
                      }}
                    >
                      <Flag size={14} />
                      {isEs ? '¿Seguro?' : 'Confirm?'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button button--outline button--xs"
                      onClick={() => setResignConfirm(true)}
                    >
                      <Flag size={14} />
                      {isEs ? 'Abandonar' : 'Resign'}
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <aside className="live-arena__side-col live-surface">
          {snapshot.status === 'waiting' ? (
            <div className="live-waiting-panel">
              <span className="live-waiting-eyebrow">
                <span className="live-waiting-dot" aria-hidden="true" />
                {isEs ? 'Esperando rival' : 'Waiting for opponent'}
              </span>
              <h2>{isEs ? 'Comparte este código o enlace' : 'Share this code or invite link'}</h2>
              <div className="live-waiting-code">{roomCode}</div>
              <input
                type="text"
                readOnly
                className="live-waiting-url"
                value={buildInviteUrl(roomCode)}
                aria-label={isEs ? 'Enlace de invitación' : 'Invite link'}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="live-waiting-actions">
                <button type="button" className="button button--primary" onClick={() => void handleCopyInvite('link')}>
                  <Copy size={16} />
                  {isEs ? 'Copiar enlace' : 'Copy invite link'}
                </button>
                <button type="button" className="button button--outline" onClick={() => void handleCopyInvite('code')}>
                  {isEs ? 'Copiar código' : 'Copy code'}
                </button>
                <button type="button" className="button button--outline" onClick={() => void handleShareInvite()}>
                  <Share2 size={16} />
                  {isEs ? 'Compartir' : 'Share'}
                </button>
              </div>
              <div className="live-waiting-meta">
                <span className="live-pill">
                  {myRole === 'w' ? (isEs ? '♔ Blancas' : '♔ White') : isEs ? '♚ Negras' : '♚ Black'}
                </span>
                <span className="live-pill">
                  {snapshot.timeControl.unlimited ? (isEs ? '∞ Sin reloj' : '∞ Unlimited') : snapshot.timeControl.label}
                </span>
                <span className="live-pill">
                  {snapshot.allowTakebacks
                    ? isEs
                      ? 'Deshacer: Sí'
                      : 'Takebacks: On'
                    : isEs
                      ? 'Deshacer: No'
                      : 'Takebacks: Off'}
                </span>
                <span className="live-pill">
                  {snapshot.allowSpectators
                    ? isEs
                      ? 'Espectadores: Sí'
                      : 'Spectators: On'
                    : isEs
                      ? 'Espectadores: No'
                      : 'Spectators: Off'}
                </span>
              </div>
              <p className="muted live-waiting-hint">
                {isEs
                  ? 'El tablero ya está listo. La partida comenzará automáticamente en cuanto se conecte tu rival.'
                  : 'The board is ready. The game will start automatically as soon as your opponent joins.'}
              </p>
            </div>
          ) : (
            <>
              {snapshot.status === 'finished' ? (
                <div className="live-result-banner">
                  <div>
                    <strong>{snapshot.result}</strong>
                    <span>{terminationLabel(snapshot.termination, isEs)}</span>
                  </div>
                  <div className="row-actions">
                    {isPlayer ? (
                      <button
                        type="button"
                        className="button button--primary button--xs"
                        disabled={outgoingRematch}
                        onClick={() => connRef.current?.offerRematch()}
                      >
                        <RotateCcw size={13} />
                        {outgoingRematch ? (isEs ? 'Revancha…' : 'Rematch sent') : isEs ? 'Revancha' : 'Rematch'}
                      </button>
                    ) : null}
                    {savedSessionId ? (
                      <button
                        type="button"
                        className="button button--outline button--xs"
                        onClick={() => setPostLinkOpen((v) => !v)}
                      >
                        <UserPlus size={13} />
                        {isEs ? 'Alumnos' : 'Students'}
                      </button>
                    ) : null}
                    {savedGameId ? (
                      <Link
                        to={`/analysis?game=${encodeURIComponent(savedGameId)}`}
                        className="button button--outline button--xs"
                      >
                        <BarChart3 size={13} />
                        {isEs ? 'Análisis' : 'Analysis'}
                      </Link>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {postLinkOpen && savedSessionId ? (
                <div className="live-post-link">
                  <small className="muted">
                    {isEs
                      ? 'Vincula cada jugador en tu SQLite para organizarlo por alumno:'
                      : 'Link each seat in your SQLite to organize by student:'}
                  </small>
                  <div className="live-post-link__grid">
                    <PlayerPicker
                      value={postWhiteId}
                      onChange={setPostWhiteId}
                      followed={followed}
                      label={`♔ ${whiteName}`}
                      size="sm"
                    />
                    <PlayerPicker
                      value={postBlackId}
                      onChange={setPostBlackId}
                      followed={followed}
                      label={`♚ ${blackName}`}
                      size="sm"
                    />
                  </div>
                  <div className="live-link-modal__create-row">
                    <input
                      type="text"
                      value={newStudentName}
                      onChange={(e) => setNewStudentName(e.target.value)}
                      placeholder={isEs ? 'Crear alumno rápido…' : 'Quick create student…'}
                    />
                    <button
                      type="button"
                      className="button button--outline button--xs"
                      disabled={!newStudentName.trim()}
                      onClick={() => void handleQuickCreateStudent('w')}
                    >
                      +♔
                    </button>
                    <button
                      type="button"
                      className="button button--outline button--xs"
                      disabled={!newStudentName.trim()}
                      onClick={() => void handleQuickCreateStudent('b')}
                    >
                      +♚
                    </button>
                    <button
                      type="button"
                      className="button button--primary button--xs"
                      onClick={() => void handleSavePostLinks()}
                    >
                      {isEs ? 'Guardar' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : null}

              {!isNarrowViewport ? offerDockNode : null}

              <div className="live-side-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'chat'}
                  className={cx('live-side-tab', sideTab === 'chat' && 'is-active')}
                  onClick={() => {
                    setSideTab('chat')
                    setUnreadChat(0)
                  }}
                >
                  <MessageSquareText size={14} />
                  {isEs ? 'Chat' : 'Chat'}
                  {unreadChat > 0 ? <span className="live-unread-badge">{unreadChat}</span> : null}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sideTab === 'moves'}
                  className={cx('live-side-tab', sideTab === 'moves' && 'is-active')}
                  onClick={() => setSideTab('moves')}
                >
                  {isEs ? `Jugadas (${snapshot.moves.length})` : `Moves (${snapshot.moves.length})`}
                </button>
                {snapshot.status === 'finished' ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sideTab === 'review'}
                    className={cx('live-side-tab', sideTab === 'review' && 'is-active')}
                    onClick={() => setSideTab('review')}
                  >
                    <BarChart3 size={14} />
                    {isEs ? 'Revisión' : 'Review'}
                  </button>
                ) : null}
              </div>

              <div className="live-side-body">
                {sideTab === 'chat' ? (
                  <LiveChatPanel
                    messages={snapshot.chat}
                    myRole={myRole}
                    typingName={typingName}
                    onSend={(text, ref) => connRef.current?.sendChat(text, ref)}
                    onTyping={(t) => connRef.current?.sendTyping(t)}
                    onJumpToPly={(ply) => jumpToPly(ply)}
                    draftRefMove={draftChatRef}
                    onClearDraftRef={() => setDraftChatRef(null)}
                    isEs={isEs}
                  />
                ) : null}

                {sideTab === 'moves' ? (
                  <div className="live-movelist">
                    {movePairs.length === 0 ? (
                      <p className="muted" style={{ padding: '12px' }}>
                        {isEs ? 'Esperando la primera jugada…' : 'Waiting for the first move…'}
                      </p>
                    ) : (
                      movePairs.map((pair) => (
                        <div key={pair.num} className="live-movelist__row">
                          <span className="live-movelist__num">{pair.num}.</span>
                          <button
                            type="button"
                            className={cx('live-movelist__san', viewPly === pair.w?.ply && 'is-active')}
                            onClick={() => pair.w && jumpToPly(pair.w.ply)}
                          >
                            {pair.w?.san ?? ''}
                          </button>
                          <button
                            type="button"
                            className={cx('live-movelist__san', viewPly === pair.b?.ply && 'is-active')}
                            onClick={() => pair.b && jumpToPly(pair.b.ply)}
                          >
                            {pair.b?.san ?? ''}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                ) : null}

                {sideTab === 'review' && snapshot.status === 'finished' ? (
                  <CollaborativeReviewPanel
                    pgn={livePgn}
                    savedGameId={savedGameId}
                    timeControl={roomTimeControl}
                    myName={myNameResolved}
                    partnerName={partnerName}
                    review={syncEnabled ? snapshot.review : { ...snapshot.review, variation: localVariation }}
                    currentPly={viewPly}
                    currentFen={displayedFen}
                    syncEnabled={syncEnabled}
                    onToggleSync={() => {
                      setSyncEnabled((v) => {
                        const next = !v
                        setLocalVariation(null)
                        return next
                      })
                    }}
                    drawColor={drawColor}
                    onDrawColorChange={setDrawColor}
                    onClearDraw={handleClearDraw}
                    onJumpToPly={jumpToPly}
                    onSelectVariation={handleSelectVariation}
                    onEvalUpdate={setLiveEval}
                    onAnalyzingBroadcast={(stage, pct) => connRef.current?.sendReviewAnalyzing(stage, pct)}
                    onShareAnalysis={(shared: SharedReviewAnalysis) => connRef.current?.sendReviewAnalysis(shared)}
                    onCommentMove={(movePly, moveSan) => {
                      setDraftChatRef({ movePly, moveSan })
                      setSideTab('chat')
                      setUnreadChat(0)
                    }}
                    onToggleBestArrow={(show, move) => {
                      setShowBestArrow(show)
                      setBestArrowMove(move)
                    }}
                    showBestArrow={showBestArrow}
                    isEs={isEs}
                    isPlayer={isPlayer}
                  />
                ) : null}
              </div>
            </>
          )}
        </aside>
      </div>
      {isNarrowViewport && offerDockNode ? createPortal(offerDockNode, document.body) : null}
    </div>
  )
}
