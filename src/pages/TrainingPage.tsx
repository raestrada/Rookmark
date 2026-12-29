import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Swords,
  Target,
  Trophy
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { buildPlayerCoachingProfile } from '../engine/playerProfile'
import {
  detectPlayerWeaknesses,
  findBestTrainingGames,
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

function formatSanPrefixPreview(sans: string[]): string {
  if (!sans.length) return ''
  const parts: string[] = []
  for (let i = 0; i < sans.length; i += 2) {
    const num = Math.floor(i / 2) + 1
    parts.push(`${num}. ${sans[i]}${sans[i + 1] ? ` ${sans[i + 1]}` : ''}`)
  }
  return parts.join(' ')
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

  const activeWeakness: DetectedWeakness | null = useMemo(() => {
    if (!contextData || !contextData.weaknesses.length) return null
    if (customQuery.trim()) return null
    return contextData.weaknesses.find((w) => w.id === selectedWeaknessId) ?? contextData.weaknesses[0]
  }, [contextData, selectedWeaknessId, customQuery])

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

  if (!followed.length) {
    return (
      <div className="page-container">
        <PlayersHubNav />
        <section className="surface-card empty-state">
          <Target size={28} />
          <h2>{isEs ? 'Sigue a un jugador para entrenar' : 'Follow a player to start training'}</h2>
          <p>
            {isEs
              ? 'Marca a tu jugador favorito (★) para detectar automáticamente sus debilidades, revisar su mejor partida y jugar sparring contra el clon del rival.'
              : 'Star your favorite player (★) to automatically detect weaknesses, review the best study game, and spar the opponent clone.'}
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
      <div className="page-container">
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

  return (
    <div className="page-container">
      <PlayersHubNav />

      <header className="page-header">
        <div>
          <span className="eyebrow">
            <Target size={13} /> {isEs ? 'Entrenamiento guiado' : 'Guided training'}
          </span>
          <h1>{isEs ? 'Entrenar Debilidades y Sparring' : 'Weakness Training & Sparring'}</h1>
          <p className="muted">
            {isEs
              ? 'Elige una debilidad real (o busca una apertura/tema), estudia la partida más instructiva en Análisis completo y practica con reloj rápido contra el clon del oponente.'
              : 'Pick a real weakness (or search an opening/topic), review the most instructive game in Full Analysis, and spar on a rapid clock against the opponent clone.'}
          </p>
        </div>
        <div style={{ minWidth: 260 }}>
          <PlayerPicker
            value={playerId}
            onChange={choosePlayer}
            followed={followed}
            selected={player}
            label={isEs ? '¿Quién entrena?' : 'Who is training?'}
          />
        </div>
      </header>

      {/* Step 1: Weakness selector + Manual topic search */}
      <section className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
        >
          <div>
            <strong>{isEs ? '1. Elige la debilidad o el tema' : '1. Choose a weakness or topic'}</strong>
            <div className="muted" style={{ fontSize: 12 }}>
              {isEs
                ? `Jugador: ${player.name} · Elo base estimado ${contextData.playerElo}`
                : `Player: ${player.name} · Estimated baseline Elo ${contextData.playerElo}`}
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Search size={14} className="muted" />
              <input
                type="text"
                className="text-input"
                value={customQuery}
                onChange={(e) => setCustomQuery(e.target.value)}
                placeholder={isEs ? 'Francesa, Caro-Kann, Finales…' : 'French, Caro-Kann, Endgames…'}
                style={{ minWidth: 210 }}
              />
            </label>
            <div role="group" aria-label={isEs ? 'Filtrar color' : 'Filter side'} style={{ display: 'flex', gap: 4 }}>
              {(['all', 'w', 'b'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  className={cx('button button--xs', customSide === side ? 'button--primary' : 'button--outline')}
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
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {contextData.weaknesses.slice(0, 8).map((w) => {
            const isSelected = !customQuery.trim() && activeWeakness?.id === w.id
            return (
              <button
                key={w.id}
                type="button"
                className={cx('filter-pill', isSelected && 'is-active')}
                onClick={() => {
                  setCustomQuery('')
                  setSelectedWeaknessId(w.id)
                }}
                style={{
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '8px 12px'
                }}
              >
                <span style={{ fontWeight: 700 }}>{isEs ? w.titleEs : w.titleEn}</span>
                <span style={{ fontSize: 11, opacity: 0.8 }}>{isEs ? w.subtitleEs : w.subtitleEn}</span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Step 2: Best study game */}
      <section className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
        >
          <strong>{isEs ? '2. Mejor partida recomendada para revisar' : '2. Best recommended game to review'}</strong>
          {recommendations.length > 1 ? (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {recommendations.map((rec, idx) => (
                <button
                  key={rec.game.id}
                  type="button"
                  className={cx('button button--xs', idx === selectedRecIndex ? 'button--primary' : 'button--outline')}
                  onClick={() => {
                    setSelectedRecIndex(idx)
                    setLastCompletion(null)
                    setRematchNonce((n) => n + 1)
                  }}
                >
                  {isEs ? `Opción ${idx + 1}` : `Option ${idx + 1}`}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {!activeRec ? (
          <div className="muted" style={{ padding: '12px 0' }}>
            {isEs
              ? 'No encontré partidas para esa búsqueda. Prueba otro término (p. ej. Siciliana, Francesa, Finales, Defensa) o cambia el filtro de color.'
              : 'No matching games found. Try another keyword (e.g., Sicilian, French, Endgames, Defense) or change the color filter.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: 12
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 800, fontSize: 16 }}>
                    {activeRec.game.white} vs {activeRec.game.black}
                  </span>
                  <span className="soft-badge">{activeRec.game.result}</span>
                  {activeRec.eco ? <span className="soft-badge">{activeRec.eco}</span> : null}
                  {activeRec.opponentElo ? (
                    <span className="soft-badge">
                      {isEs ? `Rival Elo ${activeRec.opponentElo}` : `Opponent Elo ${activeRec.opponentElo}`}
                    </span>
                  ) : null}
                </div>
                <div className="muted" style={{ fontSize: 13 }}>
                  {activeRec.openingName ?? (isEs ? 'Apertura general' : 'General opening')} ·{' '}
                  {isEs
                    ? `Juegas con ${activeRec.playerSide === 'w' ? 'Blancas' : 'Negras'}`
                    : `You play ${activeRec.playerSide === 'w' ? 'White' : 'Black'}`}{' '}
                  · {Math.ceil(activeRec.plies / 2)} {isEs ? 'jugadas' : 'moves'}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {(isEs ? activeRec.reasonsEs : activeRec.reasonsEn).map((r) => (
                    <span key={r} className="soft-badge">
                      <Sparkles size={11} /> {r}
                    </span>
                  ))}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Link to={`/analysis?game=${encodeURIComponent(activeRec.game.id)}`} className="button button--primary">
                  <BookOpen size={14} /> {isEs ? 'Abrir en Análisis completo' : 'Open in Full Analysis'}{' '}
                  <ExternalLink size={13} />
                </Link>
                <button
                  type="button"
                  className={cx('button', isReviewed ? 'button--outline' : 'button--ghost')}
                  onClick={() => void toggleReviewed(activeRec.game.id)}
                >
                  <CheckCircle2 size={14} />{' '}
                  {isReviewed ? (isEs ? 'Revisada ✓' : 'Reviewed ✓') : isEs ? 'Marcar revisada' : 'Mark reviewed'}
                </button>
              </div>
            </div>

            {activeRec.keyMovesSan.length > 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>
                <strong>{isEs ? activeRec.keyReasonEs : activeRec.keyReasonEn}</strong>{' '}
                <span>({formatSanPrefixPreview(activeRec.keyMovesSan)})</span>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Step 3: Clone Sparring Configuration + Embedded LiveMatchSimulator */}
      {activeRec && resolvedClone ? (
        <section className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: 12
            }}
          >
            <div>
              <strong>
                <Swords size={15} style={{ verticalAlign: -2, marginRight: 6 }} />
                {isEs
                  ? `3. Practica contra el clon de ${activeRec.opponentName}`
                  : `3. Spar against ${activeRec.opponentName}'s clone`}
              </strong>
              <div className="muted" style={{ fontSize: 12 }}>
                {isEs ? activeRec.clonePlan.reasonEs : activeRec.clonePlan.reasonEn}
                {resolvedClone.inDb
                  ? isEs
                    ? ' · Perfil cargado desde tu biblioteca.'
                    : ' · Profile loaded from your library.'
                  : isEs
                    ? ' · Perfil base con el repertorio de esta partida.'
                    : ' · Baseline profile seeded with this game.'}
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <div role="group" aria-label={isEs ? 'Elo del clon' : 'Clone Elo'} style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className={cx('button button--xs', eloPreset === 'learning' ? 'button--primary' : 'button--outline')}
                  onClick={() => {
                    setEloPreset('learning')
                    setEloOffset(0)
                  }}
                >
                  {isEs
                    ? `Aprendizaje (${activeRec.clonePlan.learningElo})`
                    : `Learning (${activeRec.clonePlan.learningElo})`}
                </button>
                <button
                  type="button"
                  className={cx('button button--xs', eloPreset === 'challenge' ? 'button--primary' : 'button--outline')}
                  onClick={() => {
                    setEloPreset('challenge')
                    setEloOffset(0)
                  }}
                >
                  {isEs
                    ? `Desafío (${activeRec.clonePlan.challengeElo})`
                    : `Challenge (${activeRec.clonePlan.challengeElo})`}
                </button>
                <button
                  type="button"
                  className={cx('button button--xs', eloPreset === 'actual' ? 'button--primary' : 'button--outline')}
                  onClick={() => {
                    setEloPreset('actual')
                    setEloOffset(0)
                  }}
                >
                  {isEs
                    ? `Rival real (${activeRec.clonePlan.actualOpponentElo})`
                    : `Actual (${activeRec.clonePlan.actualOpponentElo})`}
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="button button--outline button--xs"
                  onClick={() => setEloOffset((v) => v - 50)}
                  aria-label={isEs ? 'Bajar 50 Elo' : 'Lower 50 Elo'}
                >
                  <Minus size={12} /> 50
                </button>
                <span className="soft-badge" style={{ fontWeight: 800 }}>
                  Elo {activeCloneElo}
                </span>
                <button
                  type="button"
                  className="button button--outline button--xs"
                  onClick={() => setEloOffset((v) => v + 50)}
                  aria-label={isEs ? 'Subir 50 Elo' : 'Raise 50 Elo'}
                >
                  <Plus size={12} /> 50
                </button>
              </div>

              <div
                role="group"
                aria-label={isEs ? 'Punto de inicio' : 'Start position'}
                style={{ display: 'flex', gap: 4 }}
              >
                <button
                  type="button"
                  className={cx(
                    'button button--xs',
                    startMode === 'key_position' ? 'button--primary' : 'button--outline'
                  )}
                  disabled={activeRec.keyMovesSan.length === 0}
                  onClick={() => setStartMode('key_position')}
                >
                  {isEs ? 'Posición clave' : 'Key position'}
                </button>
                <button
                  type="button"
                  className={cx('button button--xs', startMode === 'start' ? 'button--primary' : 'button--outline')}
                  onClick={() => setStartMode('start')}
                >
                  {isEs ? 'Desde jugada 1' : 'From move 1'}
                </button>
              </div>
            </div>
          </div>

          {lastCompletion ? (
            <div
              className="surface-card"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                padding: '10px 14px',
                borderColor: humanWonLast ? 'var(--success)' : 'var(--line)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Trophy size={16} />
                <strong>
                  {humanWonLast
                    ? isEs
                      ? `¡Victoria (${lastCompletion.result})! ¿Subimos el nivel?`
                      : `Win (${lastCompletion.result})! Ready to raise the bar?`
                    : lastCompletion.result === '1/2-1/2'
                      ? isEs
                        ? 'Tablas. Excelente práctica contra el plan rival.'
                        : 'Draw. Great practice against the rival plan.'
                      : isEs
                        ? `Partida terminada (${lastCompletion.result}). Guarda o repite para afinar la línea.`
                        : `Game over (${lastCompletion.result}). Save or rematch to sharpen the line.`}
                </strong>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="button button--primary button--xs" onClick={handleRaiseElo}>
                  <Plus size={12} /> {isEs ? 'Subir +50 Elo' : 'Raise +50 Elo'}
                </button>
                <button
                  type="button"
                  className="button button--outline button--xs"
                  onClick={() => {
                    setLastCompletion(null)
                    setRematchNonce((n) => n + 1)
                  }}
                >
                  <RotateCcw size={12} /> {isEs ? 'Revancha' : 'Rematch'}
                </button>
                {recommendations.length > 1 ? (
                  <button type="button" className="button button--outline button--xs" onClick={handleNextGame}>
                    {isEs ? 'Siguiente partida' : 'Next game'} <ArrowRight size={12} />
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
            onSwapColors={() => undefined}
            onSavedToDb={refresh}
          />
        </section>
      ) : null}
    </div>
  )
}
