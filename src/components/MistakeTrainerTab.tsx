import { useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import {
  ArrowRight,
  CheckCircle2,
  Dumbbell,
  Eye,
  Flame,
  HelpCircle,
  RotateCcw,
  Target,
  Trophy,
  XCircle
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import type { FollowedPlayer, Game } from '../types'
import { formatEvaluation, uciToSan, type FullGameAnalysis } from '../engine/analysis'
import {
  extractMistakePuzzles,
  isPuzzleDue,
  sortPuzzlesForTraining,
  updateSrsEntry,
  type MistakePuzzle,
  type SrsProgressMap
} from '../engine/mistakeTrainer'
import { Chessboard, type BoardArrow } from './Chessboard'
import { FocusModeButton } from './FocusModeButton'
import { useFocusMode } from '../hooks/useFocusMode'

interface MistakeTrainerTabProps {
  player: FollowedPlayer
  games: Game[]
  analyses: Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>
}

type TrainerFilter = 'all' | 'due' | 'blunders' | 'w' | 'b'
type PuzzleStatus = 'solving' | 'wrong' | 'solved' | 'revealed'

export function MistakeTrainerTab({ player, games, analyses }: MistakeTrainerTabProps) {
  const { locale } = useLocale()
  const { focusMode, toggleFocusMode } = useFocusMode()
  const { db } = useDatabase()
  const isEs = locale.startsWith('es')
  const srsKey = `mistake_srs:${player.id}`

  const [srsMap, setSrsMap] = useState<SrsProgressMap>(() => {
    const raw = db.getSetting(srsKey)
    if (!raw) return {}
    try {
      const parsed = JSON.parse(raw) as SrsProgressMap
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  })

  const [filter, setFilter] = useState<TrainerFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [status, setStatus] = useState<PuzzleStatus>('solving')
  const [hintActive, setHintActive] = useState(false)
  const [lastAttemptSan, setLastAttemptSan] = useState<string | null>(null)
  const [sessionStreak, setSessionStreak] = useState(0)

  useEffect(() => {
    const raw = db.getSetting(srsKey)
    if (!raw) {
      setSrsMap({})
    } else {
      try {
        const parsed = JSON.parse(raw) as SrsProgressMap
        setSrsMap(parsed && typeof parsed === 'object' ? parsed : {})
      } catch {
        setSrsMap({})
      }
    }
    setSelectedId(null)
    setStatus('solving')
    setHintActive(false)
    setLastAttemptSan(null)
    setSessionStreak(0)
  }, [db, srsKey])

  const allPuzzles = useMemo(() => extractMistakePuzzles(player, games, analyses), [player, games, analyses])

  const stats = useMemo(() => {
    const now = new Date()
    let dueCount = 0
    let masteredCount = 0
    for (const p of allPuzzles) {
      const entry = srsMap[p.id]
      if (isPuzzleDue(entry, now)) dueCount += 1
      if (entry && entry.box >= 2) masteredCount += 1
    }
    return {
      total: allPuzzles.length,
      dueCount,
      masteredCount,
      blunderCount: allPuzzles.filter((p) => p.classification === 'blunder').length
    }
  }, [allPuzzles, srsMap])

  const filteredQueue = useMemo(() => {
    const now = new Date()
    const base = allPuzzles.filter((p) => {
      if (filter === 'due') return isPuzzleDue(srsMap[p.id], now)
      if (filter === 'blunders') return p.classification === 'blunder'
      if (filter === 'w' || filter === 'b') return p.side === filter
      return true
    })
    return sortPuzzlesForTraining(base, srsMap, now)
  }, [allPuzzles, filter, srsMap])

  const activePuzzle: MistakePuzzle | null = useMemo(() => {
    if (!filteredQueue.length) return null
    if (selectedId) {
      const found = filteredQueue.find((p) => p.id === selectedId)
      if (found) return found
    }
    return filteredQueue[0]
  }, [filteredQueue, selectedId])

  const saveSrs = (puzzleId: string, solved: boolean) => {
    setSrsMap((prev) => {
      const next: SrsProgressMap = {
        ...prev,
        [puzzleId]: updateSrsEntry(prev[puzzleId], solved)
      }
      void db.setSetting(srsKey, JSON.stringify(next))
      return next
    })
  }

  const goToNext = () => {
    if (!filteredQueue.length) return
    const idx = activePuzzle ? filteredQueue.findIndex((p) => p.id === activePuzzle.id) : -1
    const nextIdx = idx >= 0 && idx + 1 < filteredQueue.length ? idx + 1 : 0
    setSelectedId(filteredQueue[nextIdx].id)
    setStatus('solving')
    setHintActive(false)
    setLastAttemptSan(null)
  }

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (!activePuzzle || status === 'solved' || status === 'revealed') return

    let attemptSan = `${from}${to}`
    let deliversMate = false
    try {
      const chess = new Chess(activePuzzle.fen)
      const move = chess.move({ from, to, ...(promotion ? { promotion } : {}) })
      if (!move) return
      attemptSan = move.san
      deliversMate = chess.isCheckmate()
    } catch {
      return
    }

    const expected = activePuzzle.bestMoveUci.slice(0, 4)
    const played = `${from}${to}`
    setLastAttemptSan(attemptSan)

    if (played === expected || deliversMate) {
      setStatus('solved')
      setHintActive(false)
      setSessionStreak((s) => s + 1)
      saveSrs(activePuzzle.id, true)
    } else {
      setStatus('wrong')
      setSessionStreak(0)
      saveSrs(activePuzzle.id, false)
    }
  }

  const handleReveal = () => {
    if (!activePuzzle) return
    if (status === 'solving') {
      saveSrs(activePuzzle.id, false)
      setSessionStreak(0)
    }
    setStatus('revealed')
    setHintActive(false)
  }

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (!activePuzzle) return []
    const arrows: BoardArrow[] = []
    if (status === 'solved' || status === 'revealed') {
      arrows.push({
        from: activePuzzle.bestMoveUci.slice(0, 2),
        to: activePuzzle.bestMoveUci.slice(2, 4),
        color: '#2e9d68',
        opacity: 0.92,
        width: 18,
        label: '★'
      })
      arrows.push({
        from: activePuzzle.playedUci.slice(0, 2),
        to: activePuzzle.playedUci.slice(2, 4),
        color: '#dc2626',
        opacity: 0.72,
        width: 13
      })
    }
    return arrows
  }, [activePuzzle, status])

  const displayFen = useMemo(() => {
    if (!activePuzzle) return ''
    if (status !== 'solved') return activePuzzle.fen
    try {
      const chess = new Chess(activePuzzle.fen)
      const promo = activePuzzle.bestMoveUci[4]
      chess.move({
        from: activePuzzle.bestMoveUci.slice(0, 2),
        to: activePuzzle.bestMoveUci.slice(2, 4),
        ...(promo ? { promotion: promo } : {})
      })
      return chess.fen()
    } catch {
      return activePuzzle.fen
    }
  }, [activePuzzle, status])

  if (!allPuzzles.length) {
    return (
      <article className="coach-card engine-empty">
        <h3>
          <Target size={17} /> {isEs ? 'Entrenador de errores propios (SRS)' : 'Mistake Trainer (SRS)'}
        </h3>
        <p className="empty-copy">
          {isEs
            ? 'Analiza partidas con Stockfish primero para extraer automáticamente tus errores reales (?? y ?) en ejercicios interactivos con repetición espaciada.'
            : 'Analyze games with Stockfish first to automatically turn real blunders and mistakes into interactive spaced-repetition puzzles.'}
        </p>
      </article>
    )
  }

  const bestSan =
    activePuzzle?.bestMoveSan ??
    (activePuzzle ? uciToSan(activePuzzle.fen, activePuzzle.bestMoveUci) : null) ??
    activePuzzle?.bestMoveUci

  const currentSrs = activePuzzle ? srsMap[activePuzzle.id] : undefined

  return (
    <section className="coach-card trainer-shell">
      <div className="trainer-top">
        <div className="player-filter-bar" role="group" aria-label={isEs ? 'Filtrar ejercicios' : 'Filter puzzles'}>
          {(
            [
              { id: 'all', label: `${isEs ? 'Todos' : 'All'} (${stats.total})` },
              { id: 'due', label: `${isEs ? 'Pendientes hoy' : 'Due today'} (${stats.dueCount})` },
              { id: 'blunders', label: `${isEs ? 'Solo blunders ??' : 'Blunders only ??'} (${stats.blunderCount})` },
              { id: 'w', label: isEs ? 'Blancas' : 'White' },
              { id: 'b', label: isEs ? 'Negras' : 'Black' }
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`filter-pill ${filter === item.id ? 'is-active' : ''}`}
              onClick={() => {
                setFilter(item.id)
                setSelectedId(null)
                setStatus('solving')
                setHintActive(false)
                setLastAttemptSan(null)
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="trainer-stats">
          <Link to={`/exercises?player=${player.id}`} className="button button--outline button--sm">
            <Dumbbell size={14} /> {isEs ? 'Plan completo' : 'Full plan'}
          </Link>
          <FocusModeButton active={focusMode} onToggle={toggleFocusMode} isEs={isEs} />
          <span className="snapshot-chip">
            <Target size={12} /> {isEs ? 'Pendientes' : 'Due'}: <strong>{stats.dueCount}</strong>
          </span>
          <span className="snapshot-chip">
            <Trophy size={12} /> {isEs ? 'Dominados' : 'Mastered'}:{' '}
            <strong>
              {stats.masteredCount}/{stats.total}
            </strong>
          </span>
          <span className="snapshot-chip">
            <Flame size={12} /> {isEs ? 'Racha' : 'Streak'}: <strong>{sessionStreak}</strong>
          </span>
        </div>
      </div>

      {activePuzzle ? (
        <div className="trainer-layout">
          <div className="trainer-board-col">
            <Chessboard
              fen={displayFen}
              orientation={activePuzzle.side === 'b' ? 'black' : 'white'}
              interactive={status === 'solving' || status === 'wrong'}
              onMove={handleMove}
              arrows={boardArrows}
              hintSquare={hintActive ? activePuzzle.bestMoveUci.slice(0, 2) : null}
              showFlipButton
            />
          </div>

          <div className="trainer-panel">
            <div className="trainer-puzzle-meta">
              <span
                className={
                  activePuzzle.classification === 'blunder'
                    ? 'move-glyph move-glyph--blunder'
                    : 'move-glyph move-glyph--mistake'
                }
              >
                {activePuzzle.classification === 'blunder' ? '?? Blunder' : '? Mistake'} · −
                {activePuzzle.winPercentDrop}% Win
              </span>
              <span className="soft-badge">
                {activePuzzle.side === 'w'
                  ? isEs
                    ? 'Juegan Blancas'
                    : 'White to move'
                  : isEs
                    ? 'Juegan Negras'
                    : 'Black to move'}
              </span>
              {currentSrs ? (
                <span className="soft-badge">
                  SRS {isEs ? 'Caja' : 'Box'} {currentSrs.box}/5
                </span>
              ) : (
                <span className="soft-badge">{isEs ? 'Nuevo' : 'New'}</span>
              )}
            </div>

            <h3>
              {isEs ? 'Encuentra la mejor jugada' : 'Find the best move'} ({activePuzzle.moveNumber}
              {activePuzzle.side === 'w' ? '.' : '…'})
            </h3>
            <p className="muted trainer-game-info">
              vs <strong>{activePuzzle.opponent}</strong>
              {activePuzzle.event ? ` · ${activePuzzle.event}` : ''} · Eval:{' '}
              {formatEvaluation(activePuzzle.scoreBeforeWhite)}
            </p>

            {status === 'solving' ? (
              <div className="trainer-feedback is-idle">
                {isEs
                  ? 'Haz clic en una pieza y luego en su casilla de destino para jugar la mejor continuación.'
                  : 'Click a piece and its destination square to play the best continuation.'}
              </div>
            ) : null}

            {status === 'wrong' ? (
              <div className="trainer-feedback is-wrong">
                <XCircle size={17} />
                <div>
                  <strong>
                    {lastAttemptSan} {isEs ? 'no es la mejor jugada.' : 'is not the best move.'}
                  </strong>
                  <span>{isEs ? 'Vuelve a intentarlo o pide una pista.' : 'Try again or request a hint.'}</span>
                </div>
              </div>
            ) : null}

            {status === 'solved' ? (
              <div className="trainer-feedback is-solved">
                <CheckCircle2 size={17} />
                <div>
                  <strong>
                    {isEs ? '¡Correcto!' : 'Correct!'} {bestSan}
                  </strong>
                  <span>
                    {isEs
                      ? `En la partida se jugó ${activePuzzle.playedSan} (−${activePuzzle.winPercentDrop}% Win, −${activePuzzle.centipawnLoss} CP).`
                      : `Game move was ${activePuzzle.playedSan} (−${activePuzzle.winPercentDrop}% Win, −${activePuzzle.centipawnLoss} CP).`}
                  </span>
                </div>
              </div>
            ) : null}

            {status === 'revealed' ? (
              <div className="trainer-feedback is-revealed">
                <Eye size={17} />
                <div>
                  <strong>
                    {isEs ? 'Solución:' : 'Solution:'} {bestSan}
                  </strong>
                  <span>
                    {isEs
                      ? `Flecha verde = mejor (${bestSan}) · Flecha roja = jugada real (${activePuzzle.playedSan}).`
                      : `Green arrow = best (${bestSan}) · Red arrow = game move (${activePuzzle.playedSan}).`}
                  </span>
                </div>
              </div>
            ) : null}

            <div className="trainer-actions">
              {status === 'solving' || status === 'wrong' ? (
                <>
                  <button
                    type="button"
                    className="button button--outline button--sm"
                    onClick={() => setHintActive(true)}
                  >
                    <HelpCircle size={14} /> {isEs ? 'Pista' : 'Hint'}
                  </button>
                  <button type="button" className="button button--outline button--sm" onClick={handleReveal}>
                    <Eye size={14} /> {isEs ? 'Ver solución' : 'Show solution'}
                  </button>
                  {status === 'wrong' ? (
                    <button
                      type="button"
                      className="button button--outline button--sm"
                      onClick={() => setStatus('solving')}
                    >
                      <RotateCcw size={14} /> {isEs ? 'Reintentar' : 'Retry'}
                    </button>
                  ) : null}
                </>
              ) : (
                <button type="button" className="button button--primary button--sm" onClick={goToNext}>
                  {isEs ? 'Siguiente ejercicio' : 'Next puzzle'} <ArrowRight size={14} />
                </button>
              )}

              <Link
                to={`/analysis?game=${activePuzzle.gameId}&ply=${Math.max(0, activePuzzle.ply - 1)}`}
                className="button button--outline button--sm"
              >
                {isEs ? 'Abrir partida' : 'Open game'} <ArrowRight size={14} />
              </Link>
            </div>

            {filteredQueue.length > 1 ? (
              <div className="trainer-queue">
                <span className="filter-label">
                  {isEs ? 'Cola de ejercicios' : 'Puzzle queue'} ({filteredQueue.length})
                </span>
                <div className="trainer-queue__list">
                  {filteredQueue.slice(0, 12).map((p, idx) => {
                    const entry = srsMap[p.id]
                    const active = p.id === activePuzzle.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`trainer-queue__item ${active ? 'is-active' : ''}`}
                        onClick={() => {
                          setSelectedId(p.id)
                          setStatus('solving')
                          setHintActive(false)
                          setLastAttemptSan(null)
                        }}
                      >
                        <span className="trainer-queue__num">#{idx + 1}</span>
                        <span className="trainer-queue__opp">vs {p.opponent}</span>
                        <span
                          className={
                            p.classification === 'blunder'
                              ? 'move-glyph move-glyph--blunder'
                              : 'move-glyph move-glyph--mistake'
                          }
                        >
                          {p.classification === 'blunder' ? '??' : '?'} {p.playedSan}
                        </span>
                        {entry ? <span className="soft-badge">B{entry.box}</span> : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="empty-copy">
          {isEs
            ? '¡Excelente! No hay ejercicios pendientes en este filtro.'
            : 'Great job! No puzzles match this filter right now.'}
        </p>
      )}
    </section>
  )
}
