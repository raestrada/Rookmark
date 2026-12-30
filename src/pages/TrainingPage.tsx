import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Filter,
  Minus,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Swords,
  Target,
  Trophy,
  X
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { buildPlayerCoachingProfile } from '../engine/playerProfile'
import {
  detectPlayerWeaknesses,
  findBestTrainingGames,
  weaknessMatchesQuery,
  type CloneEloPreset,
  type DetectedWeakness,
  type TrainingGameRecommendation,
  type TrainingStartMode
} from '../engine/weaknessTrainer'
import { estimateCombinedElo } from '../lib/fide'
import { cx, normalizeName } from '../lib/utils'
import { LiveMatchSimulator } from '../components/LiveMatchSimulator'
import { LoadingState } from '../components/LoadingState'
import { PlayerPicker } from '../components/PlayerPicker'
import { PlayersHubNav } from '../components/PlayersHubNav'
import type { FollowedPlayer, Game } from '../types'

function parseReviewedSet(raw: string | null): Set<string> {
  if (!raw) return new Set()
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === 'string')) : new Set()
  } catch {
    return new Set()
  }
}

function makeSyntheticOpponent(name: string, idSeed: string, refPlayer: FollowedPlayer): FollowedPlayer {
  return {
    ...refPlayer,
    id: `__rival__:${idSeed}`,
    name,
    normalizedName: normalizeName(name),
    fideId: null,
    title: null,
    note: null,
    tournamentsCount: 0,
    averageScore: null,
    averageScorePercent: null,
    latestTournament: null
  }
}

export function TrainingPage() {
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const isEs = locale.startsWith('es')

  const followed = useMemo(() => db.listFollowing(), [db, revision])
  const primaryId = db.getPrimaryFavoriteId()
  const [params, setParams] = useSearchParams()
  const [playerId, setPlayerId] = useState(() => params.get('player') ?? primaryId ?? followed[0]?.id ?? '')

  const player = useMemo<FollowedPlayer | null>(
    () => (playerId ? db.getPlayerRecord(playerId) : null),
    [db, playerId, revision]
  )

  const [view, setView] = useState<'plan' | 'sparring'>('plan')
  const [selectedWeaknessId, setSelectedWeaknessId] = useState<string>('')
  const [customQuery, setCustomQuery] = useState('')
  const [customSide, setCustomSide] = useState<'all' | 'w' | 'b'>('all')
  const [selectedRecIndex, setSelectedRecIndex] = useState(0)
  const [eloPreset, setEloPreset] = useState<CloneEloPreset>('learning')
  const [eloOffset, setEloOffset] = useState(0)
  const [startMode, setStartMode] = useState<TrainingStartMode>('key_position')
  const [rematchNonce, setRematchNonce] = useState(0)
  const [lastCompletion, setLastCompletion] = useState<{
    result: '1-0' | '0-1' | '1/2-1/2'
    plies: number
    humanSide: 'w' | 'b'
  } | null>(null)
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(() => new Set())

  const reviewedKey = playerId ? `training_reviewed:${playerId}` : ''

  useEffect(() => {
    if (!playerId && (primaryId || followed[0]?.id)) {
      setPlayerId(primaryId ?? followed[0].id)
    }
  }, [followed, playerId, primaryId])

  useEffect(() => {
    const fromUrl = params.get('player')
    if (fromUrl && fromUrl !== playerId) setPlayerId(fromUrl)
  }, [params, playerId])

  useEffect(() => {
    if (!reviewedKey) {
      setReviewedIds(new Set())
      return
    }
    setReviewedIds(parseReviewedSet(db.getSetting(reviewedKey)))
  }, [db, reviewedKey, revision])

  const choosePlayer = (id: string) => {
    setPlayerId(id)
    setSelectedWeaknessId('')
    setSelectedRecIndex(0)
    setEloOffset(0)
    setLastCompletion(null)
    setView('plan')
    const next = new URLSearchParams(params)
    if (id) next.set('player', id)
    else next.delete('player')
    setParams(next, { replace: true })
  }

  const contextData = useMemo(() => {
    if (!player) return null
    const playerGames: Game[] = db.gamesForPlayer(player.id, 140)
    const fide = db.getPlayerFideProfile(player.id)
    const libraryGames: Game[] = db.listAnalyzedGameSamples({
      limit: 120,
      offset: 0,
      excludePlayerId: player.id
    })
    const allIds = [...playerGames.map((g) => g.id), ...libraryGames.map((g) => g.id)]
    const analyses = db.getGameAnalysesMap(allIds)
    const profile = buildPlayerCoachingProfile(player, playerGames, analyses, {
      fideRating: fide?.standard ?? fide?.rapid ?? fide?.blitz ?? null
    })
    const combinedElo = estimateCombinedElo({
      stockfishElo: profile.estimatedElo,
      fideProfile: fide,
      averagePerformance: null
    }).elo
    const playerElo = combinedElo ?? profile.humanLens?.otbEquivalentElo ?? profile.estimatedElo ?? 1450
    const weaknesses = detectPlayerWeaknesses(profile)
    return { playerGames, libraryGames, analyses, profile, playerElo, weaknesses }
  }, [db, player, revision])

  const trimmedQuery = customQuery.trim()
  const isSearchActive = trimmedQuery.length > 0
  const isSideFiltered = customSide !== 'all'
  const isFiltering = isSearchActive || isSideFiltered
  const sideLabel =
    customSide === 'w' ? (isEs ? 'Blancas' : 'White') : customSide === 'b' ? (isEs ? 'Negras' : 'Black') : ''

  const activeWeakness: DetectedWeakness | null = useMemo(() => {
    if (!contextData || !contextData.weaknesses.length) return null
    if (customQuery.trim()) return null
    const sideCompatible =
      customSide === 'all'
        ? contextData.weaknesses
        : contextData.weaknesses.filter((w) => !w.side || w.side === customSide)
    return sideCompatible.find((w) => w.id === selectedWeaknessId) ?? sideCompatible[0] ?? null
  }, [contextData, selectedWeaknessId, customQuery, customSide])

  const visibleWeaknesses: DetectedWeakness[] = useMemo(() => {
    if (!contextData) return []
    return contextData.weaknesses
      .filter((weakness) => !trimmedQuery || weaknessMatchesQuery(weakness, trimmedQuery))
      .filter((weakness) => customSide === 'all' || !weakness.side || weakness.side === customSide)
      .slice(0, 5)
  }, [contextData, trimmedQuery, customSide])

  const recommendations: TrainingGameRecommendation[] = useMemo(() => {
    if (!player || !contextData) return []
    return findBestTrainingGames({
      player,
      profile: contextData.profile,
      weakness: activeWeakness,
      customQuery,
      customSide,
      playerGames: contextData.playerGames,
      libraryGames: contextData.libraryGames,
      analyses: contextData.analyses,
      playerElo: contextData.playerElo,
      limit: 3
    })
  }, [player, contextData, activeWeakness, customQuery, customSide])

  useEffect(() => {
    setSelectedRecIndex(0)
    setEloPreset('learning')
    setEloOffset(0)
    setLastCompletion(null)
  }, [selectedWeaknessId, customQuery, customSide, playerId])

  const activeRec: TrainingGameRecommendation | null = recommendations[selectedRecIndex] ?? recommendations[0] ?? null

  const activeCloneElo = useMemo(() => {
    if (!activeRec) return 1500
    const base =
      eloPreset === 'learning'
        ? activeRec.clonePlan.learningElo
        : eloPreset === 'challenge'
          ? activeRec.clonePlan.challengeElo
          : activeRec.clonePlan.actualOpponentElo
    return Math.max(800, Math.min(2600, Math.round(base + eloOffset)))
  }, [activeRec, eloPreset, eloOffset])

  const resolvedClone = useMemo(() => {
    if (!player || !activeRec) return null
    const targetNorm = normalizeName(activeRec.opponentName)
    const matches = db.searchPlayers(activeRec.opponentName, { limit: 6, excludeId: player.id })
    const exact = matches.find((m) => normalizeName(m.name) === targetNorm)
    if (exact) {
      const record = db.getPlayerRecord(exact.id)
      if (record) return { opponent: record, extraGames: [activeRec.game], inDb: true }
    }
    return {
      opponent: makeSyntheticOpponent(activeRec.opponentName, activeRec.game.id, player),
      extraGames: [activeRec.game],
      inDb: false
    }
  }, [db, player, activeRec, revision])

  const toggleReviewed = async (gameId: string) => {
    if (!reviewedKey) return
    const next = new Set(reviewedIds)
    if (next.has(gameId)) next.delete(gameId)
    else next.add(gameId)
    setReviewedIds(next)
    try {
      await db.setSetting(reviewedKey, JSON.stringify([...next]))
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const handleGameCompleted = useCallback(
    (summary: { result: '1-0' | '0-1' | '1/2-1/2'; plies: number; humanSide: 'w' | 'b' }) => {
      setLastCompletion(summary)
    },
    []
  )

  const handleStartSparring = () => {
    if (!activeRec || !resolvedClone) return
    setLastCompletion(null)
    setView('sparring')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleNextGame = () => {
    if (recommendations.length <= 1) return
    setSelectedRecIndex((prev) => (prev + 1) % recommendations.length)
    setLastCompletion(null)
    setRematchNonce((n) => n + 1)
  }

  const handleRaiseElo = () => {
    setEloOffset((prev) => prev + 50)
    setLastCompletion(null)
    setRematchNonce((n) => n + 1)
  }

  const clearFilters = () => {
    setCustomQuery('')
    setCustomSide('all')
  }

  if (!followed.length) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <span className="page-header__kicker">
              <Target size={14} /> {isEs ? 'Entrenamiento guiado' : 'Guided training'}
            </span>
            <h1>{isEs ? 'Entrenar Debilidades' : 'Weakness Sparring'}</h1>
          </div>
        </header>
        <PlayersHubNav />
        <section className="coach-card training-empty">
          <Target size={28} />
          <h2>{isEs ? 'Sigue a un jugador para entrenar' : 'Follow a player to start training'}</h2>
          <p className="muted">
            {isEs
              ? 'Marca a tu jugador favorito (★) para detectar sus debilidades, revisar su mejor partida y jugar sparring contra el clon del rival.'
              : 'Star your favorite player (★) to detect weaknesses, review the best study game, and spar the opponent clone.'}
          </p>
          <Link to="/following" className="button button--primary">
            {isEs ? 'Ir a Jugadores' : 'Go to Players'}
          </Link>
        </section>
      </div>
    )
  }

  if (!player || !contextData) {
    return (
      <div className="page">
        <PlayersHubNav />
        <LoadingState title={isEs ? 'Detectando debilidades…' : 'Detecting weaknesses…'} />
      </div>
    )
  }

  const isReviewed = activeRec ? reviewedIds.has(activeRec.game.id) : false
  const humanWonLast =
    lastCompletion &&
    ((lastCompletion.humanSide === 'w' && lastCompletion.result === '1-0') ||
      (lastCompletion.humanSide === 'b' && lastCompletion.result === '0-1'))
  const topicLabel = customQuery.trim()
    ? customQuery.trim()
    : activeWeakness
      ? isEs
        ? activeWeakness.titleEs
        : activeWeakness.titleEn
      : (activeRec?.openingName ?? (isEs ? 'Sparring' : 'Sparring'))

  return (
    <div className="page">
      <header className="page-header training-header">
        <div>
          <span className="page-header__kicker">
            <Target size={14} /> {isEs ? 'Entrenamiento guiado' : 'Guided training'}
          </span>
          <h1>{isEs ? 'Entrenar Debilidades' : 'Weakness Sparring'}</h1>
          {view === 'plan' ? (
            <p>
              {isEs
                ? 'Elige una debilidad, revisa su mejor partida y practica con reloj rápido contra el clon del rival.'
                : 'Pick a weakness, review its best study game, and spar on a rapid clock against the rival clone.'}
            </p>
          ) : null}
        </div>
        {view === 'plan' ? (
          <div className="training-player-bar">
            <PlayerPicker
              value={playerId}
              onChange={choosePlayer}
              followed={followed}
              selected={player}
              label={isEs ? '¿Quién entrena?' : 'Who is training?'}
              size="sm"
            />
            <span className="soft-badge training-elo-pill">Elo {contextData.playerElo}</span>
          </div>
        ) : null}
      </header>

      <PlayersHubNav />

      {view === 'plan' && isFiltering ? (
        <div className="training-filter-banner">
          <div className="training-filter-banner__chips">
            <span className="training-filter-banner__title">
              <Filter size={14} aria-hidden="true" /> {isEs ? 'Filtro activo' : 'Active filter'}
            </span>
            {isSearchActive ? (
              <span className="training-filter-chip">
                <Search size={12} aria-hidden="true" />
                {isEs ? 'Tema' : 'Topic'}: <strong>{trimmedQuery}</strong>
                <button
                  type="button"
                  onClick={() => setCustomQuery('')}
                  aria-label={isEs ? 'Quitar filtro de búsqueda' : 'Clear search filter'}
                >
                  <X size={12} />
                </button>
              </span>
            ) : null}
            {isSideFiltered ? (
              <span className="training-filter-chip">
                {isEs ? 'Color' : 'Side'}: <strong>{sideLabel}</strong>
                <button
                  type="button"
                  onClick={() => setCustomSide('all')}
                  aria-label={isEs ? 'Quitar filtro de color' : 'Clear side filter'}
                >
                  <X size={12} />
                </button>
              </span>
            ) : null}
          </div>
          <div className="training-filter-banner__meta">
            <span aria-live="polite">
              {isEs
                ? `${recommendations.length} partida${recommendations.length === 1 ? '' : 's'} recomendada${recommendations.length === 1 ? '' : 's'}`
                : `${recommendations.length} recommended game${recommendations.length === 1 ? '' : 's'}`}
            </span>
            <button type="button" className="button button--outline button--xs" onClick={clearFilters}>
              <RotateCcw size={12} /> {isEs ? 'Limpiar filtros' : 'Clear filters'}
            </button>
          </div>
        </div>
      ) : null}

      {view === 'plan' ? (
        <div className="training-layout">
          {/* Column 1: Pick weakness or search topic */}
          <section className="coach-card training-card" aria-labelledby="training-step-1">
            <div className="training-card__head">
              <h2 id="training-step-1">
                <span className="training-step-num">1</span>
                {isEs ? 'Debilidad o tema' : 'Weakness or topic'}
              </h2>
            </div>

            <div className="training-search-row">
              <label className={cx('training-search-field', isSearchActive && 'is-active')}>
                <Search size={15} className="muted" aria-hidden="true" />
                <input
                  type="search"
                  value={customQuery}
                  onChange={(e) => setCustomQuery(e.target.value)}
                  placeholder={isEs ? 'Francesa, Caro-Kann, Finales…' : 'French, Caro-Kann, Endgames…'}
                  aria-label={isEs ? 'Buscar apertura o tema' : 'Search opening or topic'}
                />
                {customQuery ? (
                  <button
                    type="button"
                    className="training-search-clear"
                    onClick={() => setCustomQuery('')}
                    aria-label={isEs ? 'Limpiar búsqueda' : 'Clear search'}
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </label>

              <div className="training-segmented" role="group" aria-label={isEs ? 'Filtrar color' : 'Filter side'}>
                {(['all', 'w', 'b'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    className={cx('button button--xs', customSide === side ? 'button--primary' : 'button--ghost')}
                    onClick={() => setCustomSide(side)}
                  >
                    {side === 'all'
                      ? isEs
                        ? 'Todos'
                        : 'All'
                      : side === 'w'
                        ? isEs
                          ? 'Blancas'
                          : 'White'
                        : isEs
                          ? 'Negras'
                          : 'Black'}
                  </button>
                ))}
              </div>
            </div>

            <div className="training-weakness-head">
              <span>
                {isSearchActive
                  ? isEs
                    ? `Debilidades que coinciden con «${trimmedQuery}»`
                    : `Weaknesses matching “${trimmedQuery}”`
                  : isSideFiltered
                    ? isEs
                      ? `Debilidades · ${sideLabel}`
                      : `Weaknesses · ${sideLabel}`
                    : isEs
                      ? 'Debilidades detectadas'
                      : 'Detected weaknesses'}
              </span>
              {isFiltering ? (
                <span className="training-weakness-head__hint">
                  {isEs ? 'La búsqueda y el color filtran ambas columnas' : 'Search and side filter both columns'}
                </span>
              ) : null}
            </div>

            {visibleWeaknesses.length ? (
              <div
                className="training-weakness-list"
                role="listbox"
                aria-label={isEs ? 'Debilidades detectadas' : 'Detected weaknesses'}
              >
                {visibleWeaknesses.map((w) => {
                  const isSelected = !isSearchActive && activeWeakness?.id === w.id
                  return (
                    <button
                      key={w.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={cx('training-weakness-item', isSelected && 'is-active')}
                      onClick={() => {
                        setCustomQuery('')
                        setSelectedWeaknessId(w.id)
                      }}
                    >
                      <div className="training-weakness-item__text">
                        <strong>{isEs ? w.titleEs : w.titleEn}</strong>
                        <span>{isEs ? w.subtitleEs : w.subtitleEn}</span>
                      </div>
                      <ArrowRight size={15} className="training-weakness-item__arrow" aria-hidden="true" />
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="training-weakness-empty">
                <strong>
                  {isSearchActive
                    ? isEs
                      ? 'Ninguna debilidad coincide con la búsqueda'
                      : 'No weakness matches your search'
                    : isEs
                      ? 'No hay debilidades para ese color'
                      : 'No weaknesses for that side'}
                </strong>
                <span>
                  {isSearchActive
                    ? isEs
                      ? `Las partidas recomendadas sí se están filtrando por «${trimmedQuery}».`
                      : `Recommended games are still being filtered by “${trimmedQuery}”.`
                    : isEs
                      ? 'Cambia el color o vuelve a Todos para ver todas las debilidades.'
                      : 'Change the side or switch back to All to see every weakness.'}
                </span>
                {isFiltering ? (
                  <button type="button" className="button button--outline button--xs" onClick={clearFilters}>
                    {isEs ? 'Limpiar filtros' : 'Clear filters'}
                  </button>
                ) : null}
              </div>
            )}
          </section>

          {/* Column 2: Study game + compact sparring settings + CTA */}
          <section className="coach-card training-card" aria-labelledby="training-step-2">
            <div className="training-card__head">
              <h2 id="training-step-2">
                <span className="training-step-num">2</span>
                {isEs ? 'Partida recomendada' : 'Recommended game'}
                {isFiltering ? (
                  <span className="soft-badge training-filter-inline-badge">
                    <Search size={11} aria-hidden="true" /> {isEs ? 'Filtrada' : 'Filtered'}
                  </span>
                ) : null}
              </h2>
              {recommendations.length > 1 ? (
                <button
                  type="button"
                  className="button button--outline button--xs"
                  onClick={() => {
                    setSelectedRecIndex((prev) => (prev + 1) % recommendations.length)
                    setLastCompletion(null)
                  }}
                >
                  <RefreshCw size={12} />{' '}
                  {isEs
                    ? `Otra (${selectedRecIndex + 1}/${recommendations.length})`
                    : `Next (${selectedRecIndex + 1}/${recommendations.length})`}
                </button>
              ) : null}
            </div>

            {!activeRec ? (
              <div className="training-empty-inline muted">
                {isFiltering
                  ? isEs
                    ? `No hay partidas recomendadas que coincidan con ${isSearchActive ? `«${trimmedQuery}»` : 'el filtro'}${isSideFiltered ? ` (${sideLabel})` : ''}. Prueba con Francesa, Caro-Kann, Siciliana, Finales o limpia el filtro.`
                    : `No recommended games match ${isSearchActive ? `“${trimmedQuery}”` : 'the active filter'}${isSideFiltered ? ` (${sideLabel})` : ''}. Try French, Caro-Kann, Sicilian, Endgames, or clear the filter.`
                  : isEs
                    ? 'No hay partidas para ese filtro. Prueba con Francesa, Caro-Kann, Siciliana, Finales o cambia el color.'
                    : 'No games match that filter. Try French, Caro-Kann, Sicilian, Endgames, or change color.'}
              </div>
            ) : (
              <>
                <div className="training-game-box">
                  <div className="training-game-box__top">
                    <div className="training-game-box__title">
                      <strong>
                        {activeRec.game.white} <span className="muted">vs</span> {activeRec.game.black}
                      </strong>
                      <span className="soft-badge">{activeRec.game.result}</span>
                    </div>
                    <div className="training-game-box__meta">
                      {activeRec.eco ? <span>{activeRec.eco}</span> : null}
                      <span>{activeRec.openingName ?? (isEs ? 'Apertura general' : 'General opening')}</span>
                      <span>
                        {isEs
                          ? `Con ${activeRec.playerSide === 'w' ? 'Blancas' : 'Negras'}`
                          : `As ${activeRec.playerSide === 'w' ? 'White' : 'Black'}`}
                      </span>
                      {activeRec.opponentElo ? (
                        <span>{isEs ? `Rival ${activeRec.opponentElo}` : `Opp ${activeRec.opponentElo}`}</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="training-game-box__reasons">
                    {(isEs ? activeRec.reasonsEs : activeRec.reasonsEn).slice(0, 2).map((reason) => (
                      <span key={reason} className="soft-badge">
                        <Sparkles size={11} /> {reason}
                      </span>
                    ))}
                  </div>

                  <div className="training-game-box__links">
                    <Link
                      to={`/analysis?game=${encodeURIComponent(activeRec.game.id)}`}
                      className="button button--outline button--sm"
                    >
                      <BookOpen size={14} /> {isEs ? 'Abrir en Análisis completo' : 'Open in Full Analysis'}{' '}
                      <ExternalLink size={12} />
                    </Link>
                    <button
                      type="button"
                      className={cx('button button--sm', isReviewed ? 'button--outline is-reviewed' : 'button--ghost')}
                      onClick={() => void toggleReviewed(activeRec.game.id)}
                    >
                      <CheckCircle2 size={14} />
                      {isReviewed ? (isEs ? 'Revisada ✓' : 'Reviewed ✓') : isEs ? 'Marcar revisada' : 'Mark reviewed'}
                    </button>
                  </div>
                </div>

                <div className="training-config-grid">
                  <div className="training-config-row">
                    <span className="training-config-label">{isEs ? 'Nivel del clon' : 'Clone level'}</span>
                    <div className="training-config-controls">
                      <div
                        className="training-segmented"
                        role="group"
                        aria-label={isEs ? 'Preset de Elo' : 'Elo preset'}
                      >
                        <button
                          type="button"
                          className={cx(
                            'button button--xs',
                            eloPreset === 'learning' ? 'button--primary' : 'button--ghost'
                          )}
                          onClick={() => {
                            setEloPreset('learning')
                            setEloOffset(0)
                          }}
                        >
                          {isEs ? 'Aprendizaje' : 'Learning'}
                        </button>
                        <button
                          type="button"
                          className={cx(
                            'button button--xs',
                            eloPreset === 'challenge' ? 'button--primary' : 'button--ghost'
                          )}
                          onClick={() => {
                            setEloPreset('challenge')
                            setEloOffset(0)
                          }}
                        >
                          {isEs ? 'Desafío' : 'Challenge'}
                        </button>
                        <button
                          type="button"
                          className={cx(
                            'button button--xs',
                            eloPreset === 'actual' ? 'button--primary' : 'button--ghost'
                          )}
                          onClick={() => {
                            setEloPreset('actual')
                            setEloOffset(0)
                          }}
                        >
                          {isEs ? 'Rival real' : 'Actual'}
                        </button>
                      </div>

                      <div className="training-elo-stepper">
                        <button
                          type="button"
                          className="button button--outline button--xs"
                          onClick={() => setEloOffset((v) => v - 50)}
                          aria-label={isEs ? 'Bajar 50 Elo' : 'Lower 50 Elo'}
                        >
                          <Minus size={12} />
                        </button>
                        <strong>{activeCloneElo}</strong>
                        <button
                          type="button"
                          className="button button--outline button--xs"
                          onClick={() => setEloOffset((v) => v + 50)}
                          aria-label={isEs ? 'Subir 50 Elo' : 'Raise 50 Elo'}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="training-config-row">
                    <span className="training-config-label">{isEs ? 'Inicio' : 'Start'}</span>
                    <div className="training-config-controls">
                      <div
                        className="training-segmented"
                        role="group"
                        aria-label={isEs ? 'Punto de inicio' : 'Start mode'}
                      >
                        <button
                          type="button"
                          className={cx(
                            'button button--xs',
                            startMode === 'key_position' ? 'button--primary' : 'button--ghost'
                          )}
                          disabled={activeRec.keyMovesSan.length === 0}
                          onClick={() => setStartMode('key_position')}
                        >
                          {activeRec.keyMovesSan.length > 0
                            ? isEs
                              ? `Posición clave (j. ${Math.ceil(activeRec.keyPly / 2)})`
                              : `Key pos. (m. ${Math.ceil(activeRec.keyPly / 2)})`
                            : isEs
                              ? 'Posición clave'
                              : 'Key position'}
                        </button>
                        <button
                          type="button"
                          className={cx(
                            'button button--xs',
                            startMode === 'start' ? 'button--primary' : 'button--ghost'
                          )}
                          onClick={() => setStartMode('start')}
                        >
                          {isEs ? 'Desde jugada 1' : 'From move 1'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <p className="training-config-hint muted">
                  {startMode === 'key_position' && activeRec.keyMovesSan.length > 0
                    ? isEs
                      ? activeRec.keyReasonEs
                      : activeRec.keyReasonEn
                    : isEs
                      ? activeRec.clonePlan.reasonEs
                      : activeRec.clonePlan.reasonEn}
                </p>

                <button type="button" className="button button--primary training-cta" onClick={handleStartSparring}>
                  <Play size={16} />
                  {isEs ? 'Jugar Sparring (Rápida 15+10)' : 'Play Sparring (Rapid 15+10)'}
                </button>
              </>
            )}
          </section>
        </div>
      ) : activeRec && resolvedClone ? (
        <div className="training-sparring-view">
          <div className="coach-card training-sparring-bar">
            <button type="button" className="button button--outline button--sm" onClick={() => setView('plan')}>
              <ArrowLeft size={14} /> {isEs ? 'Cambiar tema' : 'Change topic'}
            </button>

            <div className="training-sparring-bar__summary">
              <Swords size={15} />
              <strong>{topicLabel}</strong>
              <span className="muted">·</span>
              <span>{isEs ? `vs ${activeRec.opponentName}` : `vs ${activeRec.opponentName}`}</span>
              <span className="soft-badge">Elo {activeCloneElo}</span>
            </div>

            <Link
              to={`/analysis?game=${encodeURIComponent(activeRec.game.id)}`}
              className="button button--ghost button--sm"
            >
              <BookOpen size={14} /> {isEs ? 'Análisis' : 'Analysis'}
            </Link>
          </div>

          {lastCompletion ? (
            <div className={cx('coach-card training-result-banner', humanWonLast && 'is-win')}>
              <div className="training-result-banner__title">
                <Trophy size={16} />
                <strong>
                  {humanWonLast
                    ? isEs
                      ? `¡Victoria (${lastCompletion.result})!`
                      : `Win (${lastCompletion.result})!`
                    : lastCompletion.result === '1/2-1/2'
                      ? isEs
                        ? 'Tablas. Gran práctica.'
                        : 'Draw. Great practice.'
                      : isEs
                        ? `Fin (${lastCompletion.result}). Repite para fijar la línea.`
                        : `Finished (${lastCompletion.result}). Rematch to lock it in.`}
                </strong>
              </div>
              <div className="training-result-banner__actions">
                <button type="button" className="button button--primary button--sm" onClick={handleRaiseElo}>
                  <Plus size={13} /> {isEs ? 'Subir +50 Elo' : 'Raise +50 Elo'}
                </button>
                <button
                  type="button"
                  className="button button--outline button--sm"
                  onClick={() => {
                    setLastCompletion(null)
                    setRematchNonce((n) => n + 1)
                  }}
                >
                  <RotateCcw size={13} /> {isEs ? 'Revancha' : 'Rematch'}
                </button>
                {recommendations.length > 1 ? (
                  <button type="button" className="button button--outline button--sm" onClick={handleNextGame}>
                    {isEs ? 'Siguiente' : 'Next'} <ArrowRight size={13} />
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <LiveMatchSimulator
            key={`${activeRec.game.id}:${startMode}:${rematchNonce}`}
            db={db}
            whitePlayer={activeRec.playerSide === 'w' ? player : resolvedClone.opponent}
            blackPlayer={activeRec.playerSide === 'b' ? player : resolvedClone.opponent}
            initialSimMode="play"
            initialCloneId={resolvedClone.opponent.id}
            initialHumanColor={activeRec.playerSide}
            initialTimeControl="rapid"
            initialMovesSan={
              startMode === 'key_position' && activeRec.keyMovesSan.length > 0 ? activeRec.keyMovesSan : undefined
            }
            cloneRatingOverride={activeCloneElo}
            extraCloneGames={resolvedClone.extraGames}
            onGameCompleted={handleGameCompleted}
            compactTraining
            onSwapColors={() => undefined}
            onSavedToDb={refresh}
          />
        </div>
      ) : null}
    </div>
  )
}
