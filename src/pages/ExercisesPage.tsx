import { useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  Database,
  Dumbbell,
  Eye,
  Flame,
  HelpCircle,
  RotateCcw,
  Target,
  Trophy,
  XCircle
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useBusyTask } from '../contexts/BusyContext'
import { useLocale } from '../contexts/LocaleContext'
import { useFocusMode } from '../hooks/useFocusMode'
import { formatEvaluation, uciToSan, type FullGameAnalysis } from '../engine/analysis'
import {
  buildExercisePlan,
  categoryLabel,
  createExerciseProgress,
  difficultyLabel,
  extractExercises,
  extractLibraryExercises,
  parseExerciseProgress,
  recordExerciseResult,
  summarizeExercises,
  type Exercise,
  type ExerciseCategory,
  type ExerciseProgress
} from '../engine/exercisePlan'
import { Chessboard, type BoardArrow } from '../components/Chessboard'
import { FocusModeButton } from '../components/FocusModeButton'
import { LoadingState } from '../components/LoadingState'
import { PlayerPicker } from '../components/PlayerPicker'
import { PlayersHubNav } from '../components/PlayersHubNav'
import type { FollowedPlayer, Game } from '../types'

type ExerciseStatus = 'solving' | 'wrong' | 'solved' | 'revealed'

function exerciseReasonLabel(exercise: Exercise, isEs: boolean): string {
  if (exercise.kind === 'strength') {
    if (exercise.brilliant) return isEs ? 'Jugada brillante (!!)' : 'Brilliant move (!!)'
    if (exercise.classification === 'best') return isEs ? 'Mejor jugada (★)' : 'Best move (★)'
    return isEs ? 'Buena decisión' : 'Good decision'
  }
  return exercise.classification === 'blunder'
    ? isEs
      ? 'Error grave (??)'
      : 'Blunder (??)'
    : isEs
      ? 'Error (?)'
      : 'Mistake (?)'
}

export function ExercisesPage() {
  const { db, revision } = useDatabase()
  const { locale } = useLocale()
  const { focusMode, toggleFocusMode } = useFocusMode()
  const isEs = locale.startsWith('es')

  const followed = useMemo(() => db.listFollowing(), [db, revision])
  const primaryId = db.getPrimaryFavoriteId()
  const [params, setParams] = useSearchParams()
  const [playerId, setPlayerId] = useState(() => params.get('player') ?? primaryId ?? followed[0]?.id ?? '')
  const player = useMemo<FollowedPlayer | null>(
    () => (playerId ? db.getPlayerRecord(playerId) : null),
    [db, playerId, revision]
  )

  const [pool, setPool] = useState<Exercise[]>([])
  const [loading, setLoading] = useState(false)
  const [libraryAdded, setLibraryAdded] = useState(0)
  const [progress, setProgress] = useState<ExerciseProgress>(() => createExerciseProgress())
  const [plan, setPlan] = useState<Exercise[]>([])
  const [activeIndex, setActiveIndex] = useState(0)
  const [status, setStatus] = useState<ExerciseStatus>('solving')
  const [hintActive, setHintActive] = useState(false)
  const [lastAttemptSan, setLastAttemptSan] = useState<string | null>(null)
  const [sessionStreak, setSessionStreak] = useState(0)

  useBusyTask(
    loading,
    isEs ? 'Preparando ejercicios…' : 'Preparing exercises…',
    player?.name ?? (isEs ? 'Analizando partidas y generando el plan.' : 'Analyzing games and building the plan.')
  )

  const storageKey = playerId ? `exercise_plan:${playerId}` : ''

  useEffect(() => {
    if (!primaryId && followed.length && !playerId) {
      setPlayerId(followed[0].id)
    }
  }, [followed, playerId, primaryId])

  useEffect(() => {
    const fromUrl = params.get('player')
    if (fromUrl && fromUrl !== playerId) setPlayerId(fromUrl)
  }, [params, playerId])

  const choosePlayer = (id: string) => {
    setPlayerId(id)
    const next = new URLSearchParams(params)
    if (id) next.set('player', id)
    else next.delete('player')
    setParams(next, { replace: true })
  }

  useEffect(() => {
    if (!player || !storageKey) {
      setPool([])
      setPlan([])
      setLibraryAdded(0)
      return
    }
    let active = true
    setLoading(true)
    setStatus('solving')
    setHintActive(false)
    setLastAttemptSan(null)
    setSessionStreak(0)
    const timer = window.setTimeout(() => {
      if (!active) return
      // Keep the bootstrap bounded: a few hundred games are plenty for a
      // balanced plan and avoid parsing the entire analysis library on mount.
      const gameSummaries: Game[] = db.gameSummariesForPlayer(player.id).slice(0, 120)
      const analyses = db.getGameAnalysesMap(gameSummaries.map((game) => game.id))
      const ownPool = extractExercises(player, gameSummaries, analyses)
      let nextPool = ownPool
      let added = 0
      // If the player has few analyzed games, fill the plan with positions from
      // the analyzed library of other players while keeping their own games first.
      if (ownPool.length < 36) {
        let seed = 0
        for (const char of player.id) seed = (seed * 31 + char.charCodeAt(0)) | 0
        const sample = db.listAnalyzedGameSamples({
          limit: 100,
          offset: Math.abs(seed) % 2000,
          excludePlayerId: player.id
        })
        if (sample.length) {
          const sampleAnalyses = db.getGameAnalysesMap(sample.map((game) => game.id))
          const libraryPool = extractLibraryExercises(sample, sampleAnalyses)
          const ownIds = new Set(ownPool.map((exercise) => exercise.id))
          const supplemental = libraryPool.filter((exercise) => !ownIds.has(exercise.id))
          nextPool = [...ownPool, ...supplemental]
          added = supplemental.length
        }
      }
      const nextProgress = parseExerciseProgress(db.getSetting(storageKey))
      const nextPlan = buildExercisePlan(nextPool, nextProgress, 12)
      setPool(nextPool)
      setLibraryAdded(added)
      setProgress(nextProgress)
      setPlan(nextPlan)
      setActiveIndex(0)
      setLoading(false)
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [db, player, storageKey])

  const summary = useMemo(() => summarizeExercises(pool, progress), [pool, progress])
  const ownCount = useMemo(() => pool.filter((exercise) => exercise.source === 'player').length, [pool])
  const activeExercise: Exercise | null = plan[activeIndex] ?? null
  const planIds = useMemo(() => new Set(plan.map((exercise) => exercise.id)), [plan])
  const hasMoreCandidates = useMemo(() => pool.some((exercise) => !planIds.has(exercise.id)), [pool, planIds])
  const completed = plan.filter((exercise) => progress.entries[exercise.id]?.lastResult === 'solved').length
  const categoryProgress = useMemo(() => {
    const map = new Map<ExerciseCategory, { total: number; done: number }>()
    for (const exercise of plan) {
      const current = map.get(exercise.category) ?? { total: 0, done: 0 }
      current.total += 1
      if (progress.entries[exercise.id]?.lastResult === 'solved') current.done += 1
      map.set(exercise.category, current)
    }
    return map
  }, [plan, progress])

  const saveProgress = (exercise: Exercise, solved: boolean) => {
    const next = recordExerciseResult(progress, exercise, solved)
    setProgress(next)
    if (storageKey) void db.setSetting(storageKey, JSON.stringify(next))
  }

  const goToNext = () => {
    if (!plan.length) return
    setActiveIndex((current) => (current + 1 < plan.length ? current + 1 : current))
    setStatus('solving')
    setHintActive(false)
    setLastAttemptSan(null)
  }

  const handleMove = (from: string, to: string, promotion?: string) => {
    if (!activeExercise || status === 'solved' || status === 'revealed') return
    let attemptSan = `${from}${to}`
    let deliversMate = false
    try {
      const chess = new Chess(activeExercise.fen)
      const move = chess.move({ from, to, ...(promotion ? { promotion } : {}) })
      if (!move) return
      attemptSan = move.san
      deliversMate = chess.isCheckmate()
    } catch {
      return
    }
    const expected = activeExercise.bestMoveUci.slice(0, 4)
    const played = `${from}${to}`
    setLastAttemptSan(attemptSan)
    if (played === expected || deliversMate) {
      setStatus('solved')
      setHintActive(false)
      setSessionStreak((value) => value + 1)
      saveProgress(activeExercise, true)
    } else {
      setStatus('wrong')
      setSessionStreak(0)
      saveProgress(activeExercise, false)
    }
  }

  const handleReveal = () => {
    if (!activeExercise) return
    if (status === 'solving') {
      saveProgress(activeExercise, false)
      setSessionStreak(0)
    }
    setStatus('revealed')
    setHintActive(false)
  }

  const requestMore = () => {
    if (!pool.length) return
    const more = buildExercisePlan(
      pool,
      progress,
      12,
      plan.map((exercise) => exercise.id)
    )
    if (!more.length) return
    setPlan((current) => [...current, ...more])
    setActiveIndex(plan.length)
    setStatus('solving')
    setHintActive(false)
    setLastAttemptSan(null)
  }

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (!activeExercise) return []
    const arrows: BoardArrow[] = []
    if (status === 'solved' || status === 'revealed') {
      arrows.push({
        from: activeExercise.bestMoveUci.slice(0, 2),
        to: activeExercise.bestMoveUci.slice(2, 4),
        color: '#2e9d68',
        opacity: 0.92,
        width: 18,
        label: '★'
      })
      if (activeExercise.playedUci !== activeExercise.bestMoveUci) {
        arrows.push({
          from: activeExercise.playedUci.slice(0, 2),
          to: activeExercise.playedUci.slice(2, 4),
          color: '#dc2626',
          opacity: 0.72,
          width: 13
        })
      }
    }
    return arrows
  }, [activeExercise, status])

  const displayFen = useMemo(() => {
    if (!activeExercise) return ''
    if (status !== 'solved') return activeExercise.fen
    try {
      const chess = new Chess(activeExercise.fen)
      const promo = activeExercise.bestMoveUci[4]
      chess.move({
        from: activeExercise.bestMoveUci.slice(0, 2),
        to: activeExercise.bestMoveUci.slice(2, 4),
        ...(promo ? { promotion: promo } : {})
      })
      return chess.fen()
    } catch {
      return activeExercise.fen
    }
  }, [activeExercise, status])

  const bestSan =
    activeExercise?.bestMoveSan ??
    (activeExercise ? uciToSan(activeExercise.fen, activeExercise.bestMoveUci) : null) ??
    activeExercise?.bestMoveUci

  return (
    <div className="page page--exercises">
      <header className="page-header">
        <div>
          <span className="page-header__kicker">
            <Dumbbell size={14} /> {isEs ? 'Entrenamiento personalizado' : 'Personal training'}
          </span>
          <h1>{isEs ? 'Ejercicios' : 'Exercises'}</h1>
          <p>
            {isEs
              ? 'Ejercicios generados desde las partidas reales de la base que sigues: aperturas, medio juego y finales. Nada de puzzles genéricos; cada posición sale de un error o una buena decisión que ocurrió de verdad en el tablero.'
              : 'Exercises generated from the real games in the database you follow: openings, middlegame and endgames. No generic puzzle packs; every position comes from a mistake or a good decision that actually happened over the board.'}
          </p>
        </div>
      </header>

      <PlayersHubNav section="training" />

      <section className="exercise-origin-card">
        <div className="exercise-origin-card__icon" aria-hidden="true">
          <Dumbbell size={22} />
        </div>
        <div className="exercise-origin-card__body">
          <span className="kicker">
            <Database size={13} /> {isEs ? 'Basado en partidas reales' : 'Built from real games'}
          </span>
          <h2>
            {isEs
              ? 'Tu plan sale de la base que sigues, no de un banco de puzzles'
              : 'Your plan comes from the database you follow, not a puzzle pack'}
          </h2>
          <p>
            {isEs
              ? 'Rookmark analiza las partidas con Stockfish y convierte errores y decisiones reales en ejercicios por fase. Cada posición conserva su partida, torneo, color y contexto.'
              : 'Rookmark analyzes games with Stockfish and turns real mistakes and decisions into phase-based exercises. Every position keeps its game, tournament, color and context.'}
          </p>
          <div className="exercise-origin-card__chips">
            <span>
              <Dumbbell size={12} /> {ownCount} {isEs ? 'de sus partidas' : 'from their games'}
            </span>
            <span>
              <BookOpen size={12} /> {libraryAdded} {isEs ? 'de biblioteca' : 'from the library'}
            </span>
            <span>
              <Cpu size={12} /> {isEs ? 'Stockfish local' : 'Local Stockfish'}
            </span>
          </div>
        </div>
      </section>

      <section className="stat-strip exercises-summary">
        {summary.categories.map((category) => {
          const planStat = categoryProgress.get(category.category)
          return (
            <div className="stat-card" key={category.category}>
              <Target size={18} />
              <strong>{planStat ? `${planStat.done}/${planStat.total}` : '0/0'}</strong>
              <span>{categoryLabel(category.category, isEs)}</span>
              <small className="exercise-stat-note">
                {isEs ? 'Debilidades' : 'Weaknesses'} {category.weaknesses} · {isEs ? 'Refuerzo' : 'Strength'}{' '}
                {category.strengths}
                {category.accuracy !== null ? ` · ${Math.round(category.accuracy * 100)}%` : ''}
              </small>
            </div>
          )
        })}
        <div className="stat-card">
          <Flame size={18} />
          <strong>{summary.due}</strong>
          <span>{isEs ? 'Pendientes' : 'Due'}</span>
          <small className="exercise-stat-note">
            {isEs ? 'Dificultad' : 'Difficulty'} {difficultyLabel(progress.difficulty)}
          </small>
        </div>
      </section>

      <section className="coach-card trainer-shell">
        <div className="trainer-top exercises-toolbar">
          <div className="exercises-player">
            <PlayerPicker
              value={playerId}
              onChange={choosePlayer}
              followed={followed}
              selected={player}
              label={isEs ? 'Jugador' : 'Player'}
              placeholder={isEs ? 'Elegir jugador…' : 'Choose player…'}
            />
          </div>
          <div className="trainer-stats">
            <FocusModeButton active={focusMode} onToggle={toggleFocusMode} isEs={isEs} />
            <span className="snapshot-chip">
              <Trophy size={12} /> {isEs ? 'Plan' : 'Plan'}:{' '}
              <strong>
                {completed}/{plan.length}
              </strong>
            </span>
            <span className="snapshot-chip">
              <Flame size={12} /> {isEs ? 'Racha' : 'Streak'}: <strong>{sessionStreak}</strong>
            </span>
            <span className="snapshot-chip">
              <Target size={12} /> {isEs ? 'Precisión' : 'Accuracy'}:{' '}
              <strong>{summary.accuracy !== null ? `${Math.round(summary.accuracy * 100)}%` : '—'}</strong>
            </span>
          </div>
        </div>

        {libraryAdded > 0 ? (
          <p className="exercise-library-note">
            {ownCount === 0
              ? isEs
                ? 'Este jugador aún no tiene partidas analizadas. El plan usa partidas de la biblioteca para que puedas entrenar igualmente.'
                : 'This player has no analyzed games yet. The plan uses library games so you can still train.'
              : isEs
                ? `Se añadieron ${libraryAdded} ejercicios de la biblioteca al grupo disponible porque este jugador tiene pocas partidas analizadas. Sus propias partidas siguen teniendo prioridad.`
                : `${libraryAdded} library exercises were added to the available pool because this player has few analyzed games. Their own games still take priority.`}
          </p>
        ) : null}

        {loading ? (
          <LoadingState
            compact
            title={isEs ? 'Preparando tu plan…' : 'Building your plan…'}
            subtitle={
              isEs
                ? 'Leyendo tus partidas analizadas y equilibrando aperturas, medio juego y finales.'
                : 'Reading your analyzed games and balancing openings, middlegame and endgames.'
            }
          />
        ) : !player ? (
          <div className="empty-state empty-state--compact">
            <Dumbbell size={28} />
            <p>
              {isEs
                ? 'Elige un jugador para generar un plan de ejercicios a partir de sus partidas.'
                : 'Choose a player to generate an exercise plan from their games.'}
            </p>
          </div>
        ) : !pool.length ? (
          <div className="empty-state empty-state--compact">
            <Target size={28} />
            <p>
              {isEs
                ? 'Todavía no hay partidas analizadas disponibles. Analiza partidas con Stockfish y vuelve aquí para generar ejercicios.'
                : 'There are no analyzed games available yet. Analyze games with Stockfish and come back to generate exercises.'}
            </p>
            <Link to="/analysis" className="button button--primary button--sm">
              {isEs ? 'Ir a Análisis' : 'Go to Analysis'} <ArrowRight size={14} />
            </Link>
          </div>
        ) : activeExercise ? (
          <div className="trainer-layout">
            <div className="trainer-board-col">
              <Chessboard
                fen={displayFen}
                orientation={activeExercise.side === 'b' ? 'black' : 'white'}
                interactive={status === 'solving' || status === 'wrong'}
                onMove={handleMove}
                arrows={boardArrows}
                hintSquare={hintActive ? activeExercise.bestMoveUci.slice(0, 2) : null}
                showFlipButton
              />
            </div>

            <div className="trainer-panel">
              <div className="trainer-puzzle-meta">
                <span className={`soft-badge exercise-badge exercise-badge--${activeExercise.category}`}>
                  {categoryLabel(activeExercise.category, isEs)}
                </span>
                <span className={`soft-badge exercise-badge exercise-badge--${activeExercise.kind}`}>
                  {activeExercise.kind === 'weakness'
                    ? isEs
                      ? 'Debilidad'
                      : 'Weakness'
                    : isEs
                      ? 'Refuerzo'
                      : 'Strength'}
                </span>
                <span className={`soft-badge exercise-source exercise-source--${activeExercise.source}`}>
                  {activeExercise.source === 'library'
                    ? isEs
                      ? 'Biblioteca'
                      : 'Library'
                    : isEs
                      ? 'Tu partida'
                      : 'Your game'}
                </span>
                <span className="soft-badge">{difficultyLabel(activeExercise.difficulty)}</span>
                {activeExercise.category === 'opening' && activeExercise.openingName ? (
                  <span className="soft-badge">
                    {activeExercise.openingEco ? `${activeExercise.openingEco} · ` : ''}
                    {activeExercise.openingName}
                  </span>
                ) : null}
              </div>

              <div className="exercise-provenance">
                <span>
                  <Trophy size={12} />
                  {activeExercise.event ?? (isEs ? 'Partida analizada' : 'Analyzed game')}
                </span>
                <span>
                  <Target size={12} />
                  {categoryLabel(activeExercise.category, isEs)}
                </span>
                <span className={activeExercise.kind === 'weakness' ? 'is-weakness' : 'is-strength'}>
                  {exerciseReasonLabel(activeExercise, isEs)}
                </span>
                {activeExercise.date ? <span>{activeExercise.date}</span> : null}
              </div>

              <h3>
                {activeExercise.kind === 'weakness'
                  ? isEs
                    ? 'Encuentra la mejor jugada'
                    : 'Find the best move'
                  : isEs
                    ? 'Encuentra la jugada que jugaste'
                    : 'Find the move you played'}{' '}
                ({activeExercise.moveNumber}
                {activeExercise.side === 'w' ? '.' : '…'})
              </h3>
              <p className="muted trainer-game-info">
                {activeExercise.source === 'library' ? (
                  <>
                    <strong>{activeExercise.gameWhite}</strong> vs <strong>{activeExercise.gameBlack}</strong>
                  </>
                ) : (
                  <>
                    vs <strong>{activeExercise.opponent}</strong>
                  </>
                )}
                {' · '}Eval: {formatEvaluation(activeExercise.scoreBeforeWhite)}
              </p>

              {status === 'solving' ? (
                <div className="trainer-feedback is-idle">
                  {isEs
                    ? 'Haz clic en una pieza y luego en su casilla de destino. Si fallas, puedes reintentar o pedir una pista.'
                    : 'Click a piece and its destination square. If you miss, retry or ask for a hint.'}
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
                      {activeExercise.kind === 'weakness'
                        ? isEs
                          ? `En la partida se jugó ${activeExercise.playedSan} (−${activeExercise.winPercentDrop}% Win).`
                          : `Game move was ${activeExercise.playedSan} (−${activeExercise.winPercentDrop}% Win).`
                        : isEs
                          ? 'Esta era una de tus mejores jugadas. La has reproducido correctamente.'
                          : 'This was one of your best moves. You reproduced it correctly.'}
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
                        ? `Flecha verde = mejor jugada${activeExercise.playedUci !== activeExercise.bestMoveUci ? ` (${activeExercise.playedSan})` : ''}.`
                        : `Green arrow = best move${activeExercise.playedUci !== activeExercise.bestMoveUci ? ` (${activeExercise.playedSan})` : ''}.`}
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
                  <button
                    type="button"
                    className="button button--primary button--sm"
                    onClick={goToNext}
                    disabled={activeIndex + 1 >= plan.length}
                  >
                    {isEs ? 'Siguiente ejercicio' : 'Next exercise'} <ArrowRight size={14} />
                  </button>
                )}

                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={requestMore}
                  disabled={!hasMoreCandidates}
                  title={
                    hasMoreCandidates
                      ? isEs
                        ? 'Añade otro bloque equilibrado de ejercicios'
                        : 'Add another balanced block of exercises'
                      : isEs
                        ? 'No quedan más ejercicios disponibles. Analiza más partidas.'
                        : 'No more exercises are available. Analyze more games.'
                  }
                >
                  <Dumbbell size={14} /> {isEs ? 'Pedir más' : 'Request more'}
                </button>

                <Link
                  to={`/analysis?game=${activeExercise.gameId}&ply=${Math.max(0, activeExercise.ply - 1)}`}
                  className="button button--outline button--sm"
                >
                  {isEs ? 'Abrir partida' : 'Open game'} <ArrowRight size={14} />
                </Link>
              </div>

              {activeIndex + 1 >= plan.length && status !== 'solving' ? (
                <div className="exercise-plan-end">
                  <strong>{isEs ? 'Plan completado.' : 'Plan complete.'}</strong>{' '}
                  {hasMoreCandidates
                    ? isEs
                      ? 'Pide más ejercicios para seguir equilibrando tus debilidades y mantener tus ventajas.'
                      : 'Request more exercises to keep balancing your weaknesses and maintaining your strengths.'
                    : isEs
                      ? 'No quedan más ejercicios en esta base. Analiza más partidas para ampliar el plan.'
                      : 'No more exercises are available in this database. Analyze more games to expand the plan.'}
                </div>
              ) : null}

              <div className="trainer-queue">
                <span className="filter-label">
                  {isEs ? 'Plan de ejercicios' : 'Exercise plan'} ({plan.length})
                </span>
                <div className="trainer-queue__list">
                  {plan.map((exercise, index) => {
                    const entry = progress.entries[exercise.id]
                    const active = index === activeIndex
                    return (
                      <button
                        key={exercise.id}
                        type="button"
                        className={`trainer-queue__item ${active ? 'is-active' : ''}`}
                        onClick={() => {
                          setActiveIndex(index)
                          setStatus('solving')
                          setHintActive(false)
                          setLastAttemptSan(null)
                        }}
                      >
                        <span className="trainer-queue__num">#{index + 1}</span>
                        <span className={`exercise-dot exercise-dot--${exercise.category}`} />
                        <span className="trainer-queue__opp">
                          {categoryLabel(exercise.category, isEs)} ·{' '}
                          {exercise.kind === 'weakness'
                            ? isEs
                              ? 'debilidad'
                              : 'weakness'
                            : isEs
                              ? 'refuerzo'
                              : 'strength'}
                          {exercise.source === 'library' ? (isEs ? ' · biblioteca' : ' · library') : ''}
                        </span>
                        <span
                          className={
                            exercise.classification === 'blunder'
                              ? 'move-glyph move-glyph--blunder'
                              : 'move-glyph move-glyph--mistake'
                          }
                        >
                          {exercise.classification === 'blunder' ? '??' : exercise.kind === 'strength' ? '★' : '?'}
                        </span>
                        {entry ? <span className="soft-badge">B{entry.box}</span> : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="empty-state empty-state--compact">
            <Trophy size={28} />
            <p>
              {isEs
                ? 'No hay más ejercicios disponibles con este filtro. Analiza más partidas o pide un plan nuevo.'
                : 'No more exercises are available for this filter. Analyze more games or request a new plan.'}
            </p>
            <button
              type="button"
              className="button button--primary button--sm"
              onClick={requestMore}
              disabled={!hasMoreCandidates}
            >
              {isEs ? 'Pedir más' : 'Request more'} <ArrowRight size={14} />
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
