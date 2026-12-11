import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  Compass,
  Dices,
  ExternalLink,
  Lightbulb,
  LoaderCircle,
  Play,
  RotateCcw,
  Sparkles,
  Star,
  Target,
  Trophy
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { FollowedPlayer } from '../types'
import { buildPlayerCoachingProfile } from '../engine/playerProfile'
import { ARCHETYPE_LABELS } from '../engine/playerArchetype'
import { CHESS_SCHOOL_INFO } from '../engine/chessSchool'
import {
  buildPlayerStudyBrief,
  clearSeenMasterGameKeys,
  discoverMasterGame,
  loadSeenMasterGameKeys,
  markMasterGameSeen,
  shortDisplayName,
  type MasterGameRecommendation,
  type StudyAngle
} from '../engine/masterGameFinder'
import { ArchetypeIcon } from './ArchetypeIcon'

interface MasterGameSpotlightProps {
  following: FollowedPlayer[]
  onOpenGame: (gameId: string) => void
}

export function MasterGameSpotlight({ following, onOpenGame }: MasterGameSpotlightProps) {
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const isEs = locale.startsWith('es')

  const primaryFavoriteId = db.getPrimaryFavoriteId()

  const sortedFollowing = useMemo(() => {
    return [...following].sort((a, b) => {
      if (a.id === primaryFavoriteId && b.id !== primaryFavoriteId) return -1
      if (b.id === primaryFavoriteId && a.id !== primaryFavoriteId) return 1
      return a.name.localeCompare(b.name, locale, { sensitivity: 'base' })
    })
  }, [following, primaryFavoriteId, locale])

  const defaultPlayerId = useMemo(() => {
    if (!sortedFollowing.length) return null
    if (primaryFavoriteId && sortedFollowing.some((p) => p.id === primaryFavoriteId)) {
      return primaryFavoriteId
    }
    return sortedFollowing[0].id
  }, [sortedFollowing, primaryFavoriteId])

  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(defaultPlayerId)
  const [angle, setAngle] = useState<StudyAngle>('balanced')
  const [recommendation, setRecommendation] = useState<MasterGameRecommendation | null>(null)
  const [loading, setLoading] = useState(false)
  const [openingBoard, setOpeningBoard] = useState(false)
  const [seenKeys, setSeenKeys] = useState<string[]>([])
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!sortedFollowing.length) {
      setSelectedPlayerId(null)
      return
    }
    setSelectedPlayerId((current) => {
      if (current && sortedFollowing.some((p) => p.id === current)) return current
      return defaultPlayerId
    })
  }, [sortedFollowing, defaultPlayerId])

  useEffect(() => {
    if (!selectedPlayerId) {
      setSeenKeys([])
      setRecommendation(null)
      return
    }
    setSeenKeys(loadSeenMasterGameKeys(selectedPlayerId))
    setRecommendation(null)
  }, [selectedPlayerId])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const selectedPlayer = useMemo(
    () => sortedFollowing.find((p) => p.id === selectedPlayerId) ?? null,
    [sortedFollowing, selectedPlayerId]
  )

  const brief = useMemo(() => {
    if (!selectedPlayer) return null
    const playerGames = db.gamesForPlayer(selectedPlayer.id)
    const analysesMap = db.getGameAnalysesMap(playerGames.map((g) => g.id))
    const profile = buildPlayerCoachingProfile(selectedPlayer, playerGames, analysesMap)
    return buildPlayerStudyBrief(selectedPlayer, profile, playerGames)
  }, [db, selectedPlayer, revision])

  const handleDiscover = async () => {
    if (!brief || loading) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    try {
      const currentSeen = loadSeenMasterGameKeys(brief.playerId)
      const result = await discoverMasterGame({
        brief,
        angle,
        seenKeys: currentSeen,
        signal: controller.signal
      })
      if (controller.signal.aborted) return
      if (result.historyReset) {
        clearSeenMasterGameKeys(brief.playerId)
        showToast(
          isEs
            ? 'Ya exploraste toda la colección offline: reiniciamos el historial para seguir descubriendo.'
            : 'You explored the full offline collection — history reset so you can keep discovering.',
          'info'
        )
      }
      const updatedSeen = markMasterGameSeen(brief.playerId, result.key)
      setSeenKeys(updatedSeen)
      setRecommendation(result)
    } catch (reason) {
      if ((reason as Error)?.name === 'AbortError') return
      console.error(reason)
      showToast(
        isEs ? 'No se pudo buscar una partida en este momento.' : 'Could not fetch a master game right now.',
        'error'
      )
    } finally {
      if (abortRef.current === controller) {
        setLoading(false)
      }
    }
  }

  const handleOpenInBoard = async () => {
    if (!recommendation || openingBoard) return
    setOpeningBoard(true)
    try {
      const saved = await db.saveGame(recommendation.parsedGame)
      refresh()
      if (!saved.duplicate) {
        showToast(
          isEs ? 'Partida magistral guardada en tu biblioteca.' : 'Master game saved to your library.',
          'success'
        )
      }
      onOpenGame(saved.id)
    } catch (reason) {
      console.error(reason)
      showToast(
        isEs ? 'No se pudo abrir la partida en el tablero.' : 'Could not open the game on the board.',
        'error'
      )
    } finally {
      setOpeningBoard(false)
    }
  }

  const handleResetHistory = () => {
    if (!selectedPlayerId) return
    clearSeenMasterGameKeys(selectedPlayerId)
    setSeenKeys([])
    showToast(
      isEs ? 'Historial de partidas descubiertas reiniciado.' : 'Discovered games history reset.',
      'info'
    )
  }

  if (!sortedFollowing.length) {
    return (
      <section className="master-spotlight master-spotlight--empty">
        <div className="master-spotlight__head">
          <div>
            <span className="kicker">
              <Sparkles size={13} />{' '}
              {isEs ? 'Partida inspiradora · Entrenamiento' : 'Inspiring Master Game · Training'}
            </span>
            <h2>
              {isEs ? 'Descubre partidas magistrales a tu medida' : 'Discover master games tailored to you'}
            </h2>
            <p className="muted">
              {isEs
                ? 'Sigue al menos a un jugador (y marca tu favorito con ★) para que Rookmark encuentre partidas maestras diferentes cada vez según su estilo y área de mejora.'
                : 'Follow at least one player (and star your favorite ★) so Rookmark can find a fresh master game every time tailored to their style and growth area.'}
            </p>
          </div>
          <Link to="/following" className="button button--primary button--sm">
            <Star size={14} /> {isEs ? 'Ir a Seguidos' : 'Go to Following'}
          </Link>
        </div>
      </section>
    )
  }

  const isSelectedPrimary = selectedPlayer?.id === primaryFavoriteId

  return (
    <section className="master-spotlight" aria-label={isEs ? 'Partida inspiradora para mejorar' : 'Master game spotlight'}>
      <div className="master-spotlight__head">
        <div className="master-spotlight__title">
          <span className="kicker">
            <Sparkles size={13} />{' '}
            {isEs ? 'Partida inspiradora · Descubrimiento diario' : 'Master Game Spotlight · Daily Discovery'}
          </span>
          <h2>
            {isEs
              ? 'Una joya magistral para potenciar tu ajedrez'
              : 'A master gem to elevate your chess'}
          </h2>
          <p className="muted">
            {isEs
              ? 'Elige un jugador seguido y descubre una partida distinta cada vez, seleccionada según su estilo, aperturas y punto de mejora.'
              : 'Pick a followed player and uncover a different master game every time, matched to their style, openings, and improvement focus.'}
          </p>
        </div>

        <div className="master-spotlight__actions">
          <button
            type="button"
            className="button button--primary master-spotlight__cta"
            onClick={() => void handleDiscover()}
            disabled={loading || !brief}
          >
            {loading ? (
              <>
                <LoaderCircle size={16} className="spin" />
                {isEs ? 'Buscando joya…' : 'Finding a gem…'}
              </>
            ) : (
              <>
                <Dices size={16} />
                {recommendation
                  ? isEs
                    ? 'Otra partida diferente'
                    : 'Another fresh game'
                  : isEs
                    ? 'Descubrir partida'
                    : 'Discover a game'}
              </>
            )}
          </button>
        </div>
      </div>

      <div className="master-spotlight__controls">
        <label className="master-spotlight__player-select">
          <span>
            {isSelectedPrimary ? <Star size={13} fill="currentColor" /> : <Compass size={13} />}
            {isEs ? 'Jugador' : 'Player'}
          </span>
          <select
            value={selectedPlayerId ?? ''}
            onChange={(event) => setSelectedPlayerId(event.target.value)}
            aria-label={isEs ? 'Seleccionar jugador seguido' : 'Select followed player'}
          >
            {sortedFollowing.map((player) => (
              <option key={player.id} value={player.id}>
                {player.id === primaryFavoriteId ? '★ ' : ''}
                {shortDisplayName(player.name)}
                {player.federation ? ` (${player.federation})` : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="master-spotlight__angles" role="group" aria-label={isEs ? 'Enfoque de estudio' : 'Study angle'}>
          {(
            [
              { id: 'balanced', es: 'Estilo + Mejora', en: 'Style + Growth' },
              { id: 'style', es: 'Potenciar estilo', en: 'Match style' },
              { id: 'improve', es: 'Punto débil', en: 'Target weakness' }
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`preset-chip ${angle === item.id ? 'is-active' : ''}`}
              onClick={() => setAngle(item.id)}
            >
              {isEs ? item.es : item.en}
            </button>
          ))}
        </div>

        {seenKeys.length > 0 ? (
          <div className="master-spotlight__counter">
            <span className="soft-badge">
              {isEs
                ? `${seenKeys.length} ${seenKeys.length === 1 ? 'descubierta' : 'descubiertas'}`
                : `${seenKeys.length} discovered`}
            </span>
            <button
              type="button"
              className="master-spotlight__reset"
              onClick={handleResetHistory}
              title={isEs ? 'Reiniciar historial de partidas vistas' : 'Reset seen games history'}
            >
              <RotateCcw size={12} />
            </button>
          </div>
        ) : null}
      </div>

      {brief ? (
        <div className="master-spotlight__dna">
          {brief.archetype ? (
            <span className="dna-pill dna-pill--archetype">
              <ArchetypeIcon id={brief.archetype.id} size={13} />
              <strong>
                {isEs ? ARCHETYPE_LABELS[brief.archetype.id].es : ARCHETYPE_LABELS[brief.archetype.id].en}
              </strong>
              <small>{brief.archetype.reference}</small>
            </span>
          ) : (
            <span className="dna-pill">
              <Compass size={13} />
              <strong>{isEs ? 'Perfil inicial' : 'Starter profile'}</strong>
              <small>
                {isEs
                  ? 'Analiza 2+ partidas para detectar arquetipo'
                  : 'Analyze 2+ games to detect archetype'}
              </small>
            </span>
          )}

          {brief.chessSchool ? (
            <span className="dna-pill">
              <BookOpen size={13} />
              <span>{isEs ? 'Escuela:' : 'School:'}</span>
              <strong>
                {isEs
                  ? CHESS_SCHOOL_INFO[brief.chessSchool.primary].es
                  : CHESS_SCHOOL_INFO[brief.chessSchool.primary].en}
              </strong>
            </span>
          ) : null}

          <span className="dna-pill dna-pill--focus">
            <Target size={13} />
            <span>{isEs ? 'Foco de mejora:' : 'Growth focus:'}</span>
            <strong>{isEs ? brief.improvementLabelEs : brief.improvementLabelEn}</strong>
          </span>

          {brief.topOpening ? (
            <span className="dna-pill">
              <span>{isEs ? 'Repertorio:' : 'Repertoire:'}</span>
              <strong>
                {brief.topOpening.eco} · {brief.topOpening.name}
              </strong>
            </span>
          ) : null}
        </div>
      ) : null}

      {recommendation ? (
        <article className="master-spotlight__card" key={recommendation.key}>
          <div className="master-spotlight__card-top">
            <div className="master-spotlight__badges">
              <span className="soft-badge master-spotlight__source">
                <Trophy size={12} />
                {recommendation.source === 'lichess-masters'
                  ? 'Lichess Masters OTB'
                  : isEs
                    ? 'Clásico magistral'
                    : 'Timeless Classic'}
              </span>
              <span className="soft-badge">
                {recommendation.eco} · {recommendation.opening}
              </span>
              {recommendation.year ? <span className="soft-badge">{recommendation.year}</span> : null}
              <span className="soft-badge master-spotlight__side">
                {recommendation.perspective === 'w'
                  ? isEs
                    ? 'Sigue a las Blancas'
                    : 'Follow White'
                  : isEs
                    ? 'Sigue a las Negras'
                    : 'Follow Black'}
              </span>
            </div>

            <div className="master-spotlight__match">
              <h3>{isEs ? recommendation.titleEs : recommendation.titleEn}</h3>
              <div className="master-spotlight__players">
                <span className="master-spotlight__player">
                  <span className="game-side-dot game-side-dot--white" />
                  <strong>{recommendation.white}</strong>
                  {recommendation.whiteElo ? <small>{recommendation.whiteElo}</small> : null}
                </span>
                <span className="vs">vs</span>
                <span className="master-spotlight__player">
                  <span className="game-side-dot game-side-dot--black" />
                  <strong>{recommendation.black}</strong>
                  {recommendation.blackElo ? <small>{recommendation.blackElo}</small> : null}
                </span>
                <span className="soft-badge">{recommendation.result}</span>
              </div>
              {recommendation.event ? (
                <small className="muted">{recommendation.event}</small>
              ) : null}
            </div>
          </div>

          <div className="master-spotlight__coaching">
            <p className="master-spotlight__why">
              {isEs ? recommendation.whyEs : recommendation.whyEn}
            </p>
            <div className="master-spotlight__tips">
              <span className="master-spotlight__tips-label">
                <Lightbulb size={13} />{' '}
                {isEs ? 'Qué observar al reproducirla' : 'What to watch for while replaying'}
              </span>
              <ul>
                {(isEs ? recommendation.watchForEs : recommendation.watchForEn).map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="master-spotlight__card-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => void handleOpenInBoard()}
              disabled={openingBoard}
            >
              {openingBoard ? <LoaderCircle size={15} className="spin" /> : <Play size={15} />}
              {isEs ? 'Analizar en el tablero' : 'Analyze on the board'}
            </button>
            <button
              type="button"
              className="button button--outline"
              onClick={() => void handleDiscover()}
              disabled={loading}
            >
              {loading ? <LoaderCircle size={15} className="spin" /> : <Dices size={15} />}
              {isEs ? 'Sorpréndeme con otra' : 'Surprise me with another'}
            </button>
            {recommendation.lichessUrl ? (
              <a
                className="button button--ghost button--sm"
                href={recommendation.lichessUrl}
                target="_blank"
                rel="noreferrer"
              >
                Lichess <ExternalLink size={13} />
              </a>
            ) : null}
          </div>
        </article>
      ) : null}
    </section>
  )
}
