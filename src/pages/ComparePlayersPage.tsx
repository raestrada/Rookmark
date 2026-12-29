import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { Download, LoaderCircle, Play, Send, Sparkles, Square, Swords, Trash2, Trophy } from 'lucide-react'
import { useIntl } from 'react-intl'
import { Link, useSearchParams } from 'react-router-dom'
import { LoadingState } from '../components/LoadingState'
import { PlayersHubNav } from '../components/PlayersHubNav'

const LiveMatchSimulator = lazy(() =>
  import('../components/LiveMatchSimulator').then((module) => ({ default: module.LiveMatchSimulator }))
)
import { PlayerPicker } from '../components/PlayerPicker'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { FollowedPlayer, GameTimeControlFilter } from '../types'
import { buildPlayerCoachingProfile, toTemporalGames } from '../engine/playerProfile'
import { formatStrengthTrend } from '../engine/strengthModel'
import { buildTournamentProfile, isTournamentUnstarted } from '../engine/tournamentProfile'
import { findHeadToHeadMatchups } from '../engine/headToHead'
import { ageFromBirthYear, estimateCombinedElo, syncPlayerFideProfileIfNeeded } from '../lib/fide'
import { sanitizeApiKey } from '../lib/openrouter'
import { AiStatusStrip, useOpenRouterConfig } from '../components/AiStatusStrip'
import {
  buildAiCompareContext,
  buildAiCompareSystemPrompt,
  exportStandaloneHtmlReport,
  parseAiCoachOutput
} from '../lib/aiCoach'
import { buildAssistantToolPolicy, runAiAgentTurn } from '../lib/aiAgent'
import { formatDate, formatNumber } from '../lib/utils'
import { filterGamesByTimeControl } from '../lib/timeControl'
import { createFrameBudget, paintFrame } from '../lib/asyncYield'
import { TimeControlFilter } from '../components/TimeControlFilter'

interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  userText?: string
  rawContent: string
  html?: string
  suggestions?: string[]
  model?: string
}

export function ComparePlayersPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialSim = searchParams.get('mode') === 'sim'
  const rawSimMode = searchParams.get('simMode')
  const initialSimMode: 'watch' | 'play' | 'series' =
    rawSimMode === 'play' || rawSimMode === 'series' ? rawSimMode : 'watch'
  const requestedCloneId = searchParams.get('clone') ?? undefined
  const [mode, setMode] = useState<'compare' | 'sim'>(initialSim ? 'sim' : 'compare')
  const [simPickerOpen, setSimPickerOpen] = useState(false)

  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [idA, setIdA] = useState('')
  const [idB, setIdB] = useState('')

  useEffect(() => {
    if (searchParams.get('mode') === 'sim') {
      setMode('sim')
    }
  }, [searchParams])

  const { apiKey, setApiKey, model, setModel, modelLabel } = useOpenRouterConfig()
  const [showKeyConfig, setShowKeyConfig] = useState(false)

  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [streamingText, setStreamingText] = useState('')
  const [toolStatus, setToolStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [timeControlFilter, setTimeControlFilter] = useState<GameTimeControlFilter>('standard')
  const [question, setQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const appliedCloneRef = useRef<string | null>(null)

  useEffect(() => {
    const list = db.listFollowing()
    setFollowing(list)
    const fallbackPool =
      list.length >= 2
        ? list
        : [
            ...list,
            ...db
              .searchPlayers('', { limit: 6 })
              .filter((entry) => !list.some((f) => f.id === entry.id))
              .map((entry) => db.getPlayerRecord(entry.id))
              .filter((p): p is FollowedPlayer => Boolean(p))
          ]

    if (requestedCloneId && appliedCloneRef.current !== requestedCloneId && db.getPlayerRecord(requestedCloneId)) {
      const other = fallbackPool.find((p) => p.id !== requestedCloneId)
      if (other) {
        appliedCloneRef.current = requestedCloneId
        setIdA(other.id)
        setIdB(requestedCloneId)
        return
      }
    }
    const resolvedA = idA && db.getPlayerRecord(idA) ? idA : (fallbackPool[0]?.id ?? '')
    if (resolvedA !== idA) setIdA(resolvedA)
    const currentBValid = Boolean(idB && idB !== resolvedA && db.getPlayerRecord(idB))
    if (!currentBValid) {
      const fallback = fallbackPool.find((p) => p.id !== resolvedA)
      const nextB = fallback?.id ?? ''
      if (nextB !== idB) setIdB(nextB)
    }
  }, [db, revision, idA, idB, requestedCloneId])

  const playerA = useMemo(() => (idA ? db.getPlayerRecord(idA) : null), [db, revision, idA])
  const playerB = useMemo(() => (idB ? db.getPlayerRecord(idB) : null), [db, revision, idB])

  useEffect(() => {
    let active = true
    const targets = [playerA, playerB].filter((p): p is FollowedPlayer => Boolean(p?.fideId))
    if (!targets.length) return
    void Promise.all(targets.map((p) => syncPlayerFideProfileIfNeeded(db, p.id, p.fideId))).then((results) => {
      if (active && results.some((r) => r.updated)) refresh()
    })
    return () => {
      active = false
    }
  }, [db, playerA?.id, playerA?.fideId, playerB?.id, playerB?.fideId])

  const pairKey = useMemo(() => {
    if (!playerA || !playerB) return null
    const sorted = [playerA.id, playerB.id].sort()
    return `ai_compare_thread:${sorted[0]}:${sorted[1]}`
  }, [playerA, playerB])

  useEffect(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreamingText('')
    setBusy(false)
    if (!pairKey) {
      setTurns([])
      return
    }
    const raw = db.getSetting(pairKey)
    if (!raw) {
      setTurns([])
      return
    }
    try {
      const parsed = JSON.parse(raw) as ChatTurn[]
      setTurns(Array.isArray(parsed) ? parsed : [])
    } catch {
      setTurns([])
    }
    return () => {
      abortRef.current?.abort()
    }
  }, [db, pairKey])

  const persistTurns = (nextTurns: ChatTurn[]) => {
    setTurns(nextTurns)
    if (pairKey) void db.setSetting(pairKey, JSON.stringify(nextTurns))
  }

  type ComparePlayerBundle = {
    player: FollowedPlayer
    fide: ReturnType<typeof db.getPlayerFideProfile>
    age: number | null
    profile: ReturnType<typeof buildPlayerCoachingProfile>
    tournamentProfile: ReturnType<typeof buildTournamentProfile>
    combinedElo: ReturnType<typeof estimateCombinedElo>
  }
  type SharedTournamentRow = {
    tournament: ReturnType<typeof db.tournamentsForPlayer>[number]
    rankA: number | null
    ptsA: number | null
    rankB: number | null
    ptsB: number | null
  }

  const [compareBundle, setCompareBundle] = useState<{
    dataA: ComparePlayerBundle | null
    dataB: ComparePlayerBundle | null
    h2h: ReturnType<typeof findHeadToHeadMatchups> | null
    sharedTournaments: SharedTournamentRow[]
  }>({ dataA: null, dataB: null, h2h: null, sharedTournaments: [] })
  const [compareLoading, setCompareLoading] = useState(false)

  useEffect(() => {
    if (!playerA || !playerB || playerA.id === playerB.id) {
      setCompareBundle({ dataA: null, dataB: null, h2h: null, sharedTournaments: [] })
      setCompareLoading(false)
      return
    }
    const controller = new AbortController()
    let active = true
    setCompareLoading(true)
    void (async () => {
      try {
        await paintFrame()
        if (!active || controller.signal.aborted) return
        const budget = createFrameBudget(10)
        const rosterCache = new Map<string, ReturnType<typeof db.getTournamentPlayers>>()
        const getRoster = (tid: string) => {
          let cached = rosterCache.get(tid)
          if (!cached) {
            cached = db.getTournamentPlayers(tid)
            rosterCache.set(tid, cached)
          }
          return cached
        }

        const buildCompareDataAsync = async (player: FollowedPlayer): Promise<ComparePlayerBundle> => {
          const fide = db.getPlayerFideProfile(player.id)
          const birthYear = fide?.birthYear ?? player.birthYear ?? null
          const games = filterGamesByTimeControl(db.gamesForPlayer(player.id), timeControlFilter)
          const analyses = db.getGameAnalysesMap(games.map((g) => g.id))
          const playerTournaments = db.tournamentsForPlayer(player.id)
          const tournamentDates = new Map(playerTournaments.map((t) => [t.id, t.dateText]))
          const profile = buildPlayerCoachingProfile(player, games, analyses, { tournamentDates, birthYear })
          await budget.maybeYield(controller.signal)
          const tournRows = []
          for (const t of playerTournaments) {
            const entry = getRoster(t.id).find((p) => p.id === player.id)
            const pts = entry?.points ?? null
            const rounds = t.totalRounds ?? null
            tournRows.push({
              id: t.id,
              name: t.name,
              dateText: t.dateText,
              rank: entry?.rank ?? null,
              playersCount: t.playersCount,
              points: pts,
              totalRounds: rounds,
              performance: entry?.performance ?? null,
              fideRating: entry?.fideRating ?? null,
              ratingUsed: entry?.ratingUsed ?? null,
              scorePercent: pts !== null && rounds && rounds > 0 ? Math.round((pts / rounds) * 1000) / 10 : null,
              isFinal: t.isFinal,
              currentRound: t.currentRound,
              federation: t.federation
            })
            await budget.maybeYield(controller.signal)
          }
          const tournamentProfile = buildTournamentProfile(tournRows)
          const combinedElo = estimateCombinedElo({
            stockfishElo: profile.estimatedElo,
            fideProfile: fide,
            averagePerformance: tournamentProfile.averagePerformance,
            games: toTemporalGames(profile.games),
            tournaments: tournRows,
            birthYear
          })
          return {
            player,
            fide,
            age: ageFromBirthYear(birthYear),
            profile,
            tournamentProfile,
            combinedElo
          }
        }

        const dataA = await buildCompareDataAsync(playerA)
        if (!active || controller.signal.aborted) return
        const dataB = await buildCompareDataAsync(playerB)
        if (!active || controller.signal.aborted) return
        const h2h = findHeadToHeadMatchups(db, playerA, playerB)
        await budget.maybeYield(controller.signal)

        const tA = db.tournamentsForPlayer(playerA.id)
        const mapB = new Map(db.tournamentsForPlayer(playerB.id).map((t) => [t.id, t]))
        const sharedTournaments: SharedTournamentRow[] = tA
          .filter((t) => mapB.has(t.id))
          .map((t) => {
            const players = getRoster(t.id)
            const eA = players.find((p) => p.id === playerA.id)
            const eB = players.find((p) => p.id === playerB.id)
            return {
              tournament: t,
              rankA: eA?.rank ?? null,
              ptsA: eA?.points ?? null,
              rankB: eB?.rank ?? null,
              ptsB: eB?.points ?? null
            }
          })

        if (!active || controller.signal.aborted) return
        setCompareBundle({ dataA, dataB, h2h, sharedTournaments })
        setCompareLoading(false)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        console.error(err)
        if (active) setCompareLoading(false)
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [db, playerA, playerB, revision, timeControlFilter])

  const { dataA, dataB, h2h, sharedTournaments } = compareBundle

  const sendCompare = async (promptText: string, isInitial = false) => {
    if (!playerA || !playerB || busy) return
    const cleanKey = sanitizeApiKey(apiKey)
    if (!cleanKey) {
      setShowKeyConfig(true)
      showToast(isEs ? 'Ingresa tu token de OpenRouter primero.' : 'Enter your OpenRouter token first.', 'error')
      return
    }

    const userTurn: ChatTurn | null = isInitial
      ? null
      : { id: `u-${Date.now()}`, role: 'user', userText: promptText, rawContent: promptText }
    const baseTurns = isInitial ? [] : [...turns, ...(userTurn ? [userTurn] : [])]
    persistTurns(baseTurns)

    setBusy(true)
    setStreamingText('')
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const contextJson = buildAiCompareContext(db, playerA, playerB, timeControlFilter)
      const systemPrompt = `${buildAiCompareSystemPrompt(isEs)}\n\n${buildAssistantToolPolicy(isEs)}`
      const question = isEs
        ? `Compara a Jugador A: ${playerA.name} (${playerA.id}) y Jugador B: ${playerB.name} (${playerB.id}). Datos locales comparados (punto de partida; verifica y amplía con herramientas):\n\n${contextJson}\n\nUsa get_player_profile y run_sql para confirmar fuerzas, repertorios y H2H. Genera la comparativa completa en HTML y 4 preguntas sugeridas en <suggestions>.`
        : `Compare Player A: ${playerA.name} (${playerA.id}) and Player B: ${playerB.name} (${playerB.id}). Local comparison data (starting point; verify and expand with tools):\n\n${contextJson}\n\nUse get_player_profile and run_sql to confirm strengths, repertoires and H2H. Generate the full HTML comparison and 4 suggested follow-ups in <suggestions>.`

      setToolStatus(isEs ? 'Comparando jugadores…' : 'Comparing players…')
      const result = await runAiAgentTurn({
        apiKey: cleanKey,
        model,
        db,
        isEs,
        systemPrompt,
        question,
        history: baseTurns.map((t) => ({ role: t.role, content: t.rawContent })),
        signal: controller.signal,
        onDelta: (chunk) => setStreamingText((prev) => prev + chunk),
        onReset: () => setStreamingText(''),
        onStatus: setToolStatus
      })

      if (controller.signal.aborted) return
      if (!result.rawContent.trim()) return
      persistTurns([
        ...baseTurns,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          rawContent: result.rawContent,
          html: result.html,
          suggestions: result.suggestions,
          model: modelLabel
        }
      ])
      setStreamingText('')
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') showToast((err as Error)?.message ?? 'Error OpenRouter', 'error')
    } finally {
      abortRef.current = null
      setToolStatus(null)
      setBusy(false)
    }
  }

  const latestSuggestions = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'assistant' && turns[i].suggestions?.length) return turns[i].suggestions!
    }
    return []
  }, [turns])

  const combinedHtml = useMemo(
    () =>
      turns
        .filter((t) => t.role === 'assistant' && t.html)
        .map((t) => t.html!)
        .join('\n<hr class="ai-divider" />\n'),
    [turns]
  )

  if (!playerA && !playerB && !following.length && db.searchPlayers('', { limit: 2 }).length < 2) {
    return (
      <div className="page">
        <PlayersHubNav />
        <div className="empty-state">
          <Swords size={28} />
          <h2>{isEs ? 'Necesitas al menos 2 jugadores en tu base' : 'Import at least 2 players to compare'}</h2>
          <Link to="/tournaments" className="button button--primary">
            {intl.formatMessage({ id: 'following.emptyCta' })}
          </Link>
        </div>
      </div>
    )
  }

  const compareRows =
    dataA && dataB
      ? [
          {
            label: isEs ? 'Edad' : 'Age',
            a: dataA.age !== null ? `${dataA.age}` : '—',
            b: dataB.age !== null ? `${dataB.age}` : '—'
          },
          {
            label: 'Elo FIDE (STD / RPD / BLZ)',
            a: `${dataA.fide?.standard ?? '—'} / ${dataA.fide?.rapid ?? '—'} / ${dataA.fide?.blitz ?? '—'}`,
            b: `${dataB.fide?.standard ?? '—'} / ${dataB.fide?.rapid ?? '—'} / ${dataB.fide?.blitz ?? '—'}`
          },
          {
            label: isEs ? 'Elo estimado (FIDE + Perf + Stockfish)' : 'Estimated Elo (FIDE + Perf + Stockfish)',
            a:
              dataA.combinedElo.elo !== null
                ? `~${dataA.combinedElo.elo}${dataA.combinedElo.sigma != null ? ` ±${dataA.combinedElo.sigma}` : ''}${
                    formatStrengthTrend(dataA.combinedElo.trendEloPerYear, dataA.combinedElo.trendDirection, isEs)
                      ? ` (${formatStrengthTrend(dataA.combinedElo.trendEloPerYear, dataA.combinedElo.trendDirection, isEs)})`
                      : ''
                  }`
                : '—',
            b:
              dataB.combinedElo.elo !== null
                ? `~${dataB.combinedElo.elo}${dataB.combinedElo.sigma != null ? ` ±${dataB.combinedElo.sigma}` : ''}${
                    formatStrengthTrend(dataB.combinedElo.trendEloPerYear, dataB.combinedElo.trendDirection, isEs)
                      ? ` (${formatStrengthTrend(dataB.combinedElo.trendEloPerYear, dataB.combinedElo.trendDirection, isEs)})`
                      : ''
                  }`
                : '—'
          },
          {
            label: isEs ? 'Performance media / Podios' : 'Avg performance / Podiums',
            a: `${dataA.tournamentProfile.averagePerformance !== null ? Math.round(dataA.tournamentProfile.averagePerformance) : '—'} · ${dataA.tournamentProfile.podiumFinishes} 🏆`,
            b: `${dataB.tournamentProfile.averagePerformance !== null ? Math.round(dataB.tournamentProfile.averagePerformance) : '—'} · ${dataB.tournamentProfile.podiumFinishes} 🏆`
          },
          {
            label: isEs ? 'Años jugando / Ritmo anual' : 'Years active / Yearly pace',
            a:
              dataA.tournamentProfile.yearsPlaying !== null
                ? `${dataA.tournamentProfile.yearsPlaying} (${dataA.tournamentProfile.firstYear}–${dataA.tournamentProfile.lastYear}) · ${formatNumber(dataA.tournamentProfile.avgTournamentsPerYear, locale)} T/a · ${formatNumber(dataA.tournamentProfile.avgGamesPerYear, locale)} P/a`
                : '—',
            b:
              dataB.tournamentProfile.yearsPlaying !== null
                ? `${dataB.tournamentProfile.yearsPlaying} (${dataB.tournamentProfile.firstYear}–${dataB.tournamentProfile.lastYear}) · ${formatNumber(dataB.tournamentProfile.avgTournamentsPerYear, locale)} T/a · ${formatNumber(dataB.tournamentProfile.avgGamesPerYear, locale)} P/a`
                : '—'
          },
          {
            label: isEs ? 'Elo promedio de rivales' : 'Avg opponent Elo',
            a:
              (dataA.tournamentProfile.averageOpponentElo ?? dataA.profile.avgOpponentElo) !== null
                ? `~${dataA.tournamentProfile.averageOpponentElo ?? dataA.profile.avgOpponentElo}`
                : '—',
            b:
              (dataB.tournamentProfile.averageOpponentElo ?? dataB.profile.avgOpponentElo) !== null
                ? `~${dataB.tournamentProfile.averageOpponentElo ?? dataB.profile.avgOpponentElo}`
                : '—'
          },
          {
            label: isEs ? 'Torneos / Puntuación media' : 'Tournaments / Avg score',
            a: `${dataA.player.tournamentsCount} · ${formatNumber(dataA.player.averageScore, locale)}`,
            b: `${dataB.player.tournamentsCount} · ${formatNumber(dataB.player.averageScore, locale)}`
          },
          {
            label: isEs ? 'Partidas analizadas (Stockfish)' : 'Analyzed games (Stockfish)',
            a: `${dataA.profile.analyzedGames}/${dataA.profile.totalGames}`,
            b: `${dataB.profile.analyzedGames}/${dataB.profile.totalGames}`
          },
          {
            label: isEs ? 'Precisión global / ACPL' : 'Overall accuracy / ACPL',
            a:
              dataA.profile.overall.avgAccuracy !== null
                ? `${dataA.profile.overall.avgAccuracy}% · ${dataA.profile.overall.avgAcpl ?? '—'} CP`
                : '—',
            b:
              dataB.profile.overall.avgAccuracy !== null
                ? `${dataB.profile.overall.avgAccuracy}% · ${dataB.profile.overall.avgAcpl ?? '—'} CP`
                : '—'
          },
          {
            label: isEs ? 'Apertura / Medio / Final' : 'Opening / Middle / Endgame',
            a: `${dataA.profile.phases.opening.avgAccuracy ?? '—'}% / ${dataA.profile.phases.middlegame.avgAccuracy ?? '—'}% / ${dataA.profile.phases.endgame.avgAccuracy ?? '—'}%`,
            b: `${dataB.profile.phases.opening.avgAccuracy ?? '—'}% / ${dataB.profile.phases.middlegame.avgAccuracy ?? '—'}% / ${dataB.profile.phases.endgame.avgAccuracy ?? '—'}%`
          },
          {
            label: isEs
              ? 'Táctica / Posicional / Agresividad / Profilaxis'
              : 'Tactics / Positional / Aggr. / Prophylaxis',
            a: `${dataA.profile.style.tactical ?? '—'} / ${dataA.profile.style.positional ?? '—'} / ${dataA.profile.style.aggressiveness ?? '—'} / ${dataA.profile.style.prophylaxis ?? '—'}`,
            b: `${dataB.profile.style.tactical ?? '—'} / ${dataB.profile.style.positional ?? '—'} / ${dataB.profile.style.aggressiveness ?? '—'} / ${dataB.profile.style.prophylaxis ?? '—'}`
          },
          {
            label: isEs ? 'Arquetipo de juego' : 'Playing archetype',
            a: dataA.profile.archetype
              ? `${isEs ? dataA.profile.archetype.nameEs : dataA.profile.archetype.nameEn} (${dataA.profile.archetype.reference})`
              : '—',
            b: dataB.profile.archetype
              ? `${isEs ? dataB.profile.archetype.nameEs : dataB.profile.archetype.nameEn} (${dataB.profile.archetype.reference})`
              : '—'
          }
        ]
      : []

  return (
    <div className="page">
      <PlayersHubNav />

      {mode === 'sim' && playerA && playerB && playerA.id !== playerB.id ? (
        <div className="sim-compact-bar">
          <div className="sim-compact-bar__matchup">
            <strong>♔ {playerA.name}</strong>
            <span className="compare-vs">vs</span>
            <strong>♚ {playerB.name}</strong>
            <button
              type="button"
              className="button button--ghost button--sm"
              onClick={() => setSimPickerOpen((v) => !v)}
            >
              {simPickerOpen
                ? isEs
                  ? 'Ocultar selector'
                  : 'Hide picker'
                : isEs
                  ? 'Cambiar jugadores'
                  : 'Change players'}
            </button>
          </div>
          <div className="compare-mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={false}
              className="button button--sm button--outline"
              onClick={() => {
                setSimPickerOpen(false)
                setMode('compare')
                setSearchParams({}, { replace: true })
              }}
            >
              <Swords size={14} /> {isEs ? 'Comparativa y Duelo IA' : 'Comparison & AI Duel'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={true}
              className="button button--sm button--primary"
              onClick={() => {
                setMode('sim')
                setSearchParams({ mode: 'sim' }, { replace: true })
              }}
            >
              <Play size={14} /> {isEs ? 'Simulador de Partida en Vivo' : 'Live Match Simulator'}
            </button>
          </div>
        </div>
      ) : (
        <header className="page-header">
          <div>
            <span className="kicker">
              <Swords size={13} /> Head-to-Head · SQLite + IA
            </span>
            <h1>{isEs ? 'Comparar jugadores' : 'Compare players'}</h1>
            <p>
              {isEs
                ? 'Contrasta métricas de Chess-Results, FIDE, Stockfish y análisis IA lado a lado.'
                : 'Compare Chess-Results, FIDE, Stockfish, and AI coaching side by side.'}
            </p>
          </div>
        </header>
      )}

      {mode !== 'sim' || simPickerOpen || !playerA || !playerB || playerA.id === playerB.id ? (
        <section className="compare-picker">
          <div className="field">
            <span>
              {mode === 'sim'
                ? isEs
                  ? 'Jugador A (Blancas ♔)'
                  : 'Player A (White ♔)'
                : isEs
                  ? 'Jugador A'
                  : 'Player A'}
            </span>
            <PlayerPicker
              value={idA}
              onChange={setIdA}
              followed={following}
              selected={playerA}
              excludeId={idB !== idA ? idB : undefined}
              disabled={busy}
              placeholder={isEs ? 'Buscar jugador A…' : 'Search player A…'}
            />
          </div>
          <span className="compare-vs">VS</span>
          <div className="field">
            <span>
              {mode === 'sim'
                ? isEs
                  ? 'Jugador B (Negras ♚)'
                  : 'Player B (Black ♚)'
                : isEs
                  ? 'Jugador B'
                  : 'Player B'}
            </span>
            <PlayerPicker
              value={idB}
              onChange={setIdB}
              followed={following}
              selected={playerB}
              excludeId={idA !== idB ? idA : undefined}
              disabled={busy}
              placeholder={isEs ? 'Buscar jugador B…' : 'Search player B…'}
            />
          </div>
        </section>
      ) : null}

      {compareLoading ? (
        <LoadingState
          compact
          title={isEs ? 'Calculando comparativa…' : 'Computing player comparison…'}
          subtitle={
            isEs
              ? 'Cruzando torneos, H2H y métricas Stockfish.'
              : 'Cross-referencing tournaments, H2H, and Stockfish metrics.'
          }
        />
      ) : playerA && playerB && dataA && dataB && playerA.id !== playerB.id ? (
        <>
          {mode !== 'sim' || simPickerOpen ? (
            <div className="time-control-toolbar">
              <span className="filter-label">{isEs ? 'Modalidad' : 'Time control'}</span>
              <TimeControlFilter value={timeControlFilter} onChange={setTimeControlFilter} />
              <span className="time-control-toolbar__hint">
                {isEs
                  ? 'La comparativa y los perfiles usan solo esta modalidad.'
                  : 'Comparison and profiles use only this time control.'}
              </span>
            </div>
          ) : null}
          {mode !== 'sim' ? (
            <div className="compare-mode-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'compare'}
                className="button button--sm button--primary"
                onClick={() => {
                  setMode('compare')
                  setSearchParams({}, { replace: true })
                }}
              >
                <Swords size={14} /> {isEs ? 'Comparativa y Duelo IA' : 'Comparison & AI Duel'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={false}
                className="button button--sm button--outline"
                onClick={() => {
                  setSimPickerOpen(false)
                  setMode('sim')
                  setSearchParams({ mode: 'sim' }, { replace: true })
                }}
              >
                <Play size={14} /> {isEs ? 'Simulador de Partida en Vivo' : 'Live Match Simulator'}
              </button>
            </div>
          ) : null}

          {mode === 'sim' ? (
            <Suspense fallback={<LoadingState compact />}>
              <LiveMatchSimulator
                db={db}
                whitePlayer={playerA}
                blackPlayer={playerB}
                initialSimMode={initialSimMode}
                initialCloneId={requestedCloneId}
                onSwapColors={() => {
                  const prevA = idA
                  setIdA(idB)
                  setIdB(prevA)
                }}
                onSavedToDb={refresh}
              />
            </Suspense>
          ) : (
            <>
              <section className="coach-card">
                <div className="coach-card__head">
                  <h3>
                    <Swords size={17} /> {isEs ? 'Comparativa directa' : 'Side-by-side metrics'}
                  </h3>
                </div>
                <div className="table-scroll">
                  <table className="compare-table">
                    <thead>
                      <tr>
                        <th className="align-left">{isEs ? 'Métrica' : 'Metric'}</th>
                        <th>{dataA.player.name}</th>
                        <th>{dataB.player.name}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {compareRows.map((row) => (
                        <tr key={row.label}>
                          <td className="align-left">
                            <strong>{row.label}</strong>
                          </td>
                          <td>{row.a}</td>
                          <td>{row.b}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="coach-card">
                <div className="coach-card__head">
                  <h3>
                    <Swords size={17} /> {isEs ? 'Enfrentamientos directos' : 'Direct head-to-head'}
                  </h3>
                  {h2h && h2h.total > 0 ? (
                    <span className="soft-badge">
                      {h2h.winsA} - {h2h.draws} - {h2h.winsB} ({h2h.total})
                    </span>
                  ) : (
                    <span className="soft-badge">0</span>
                  )}
                </div>
                {h2h && h2h.total > 0 ? (
                  <div className="table-scroll">
                    <table className="compare-table">
                      <thead>
                        <tr>
                          <th className="align-left">{isEs ? 'Torneo / Evento' : 'Tournament / Event'}</th>
                          <th>{isEs ? 'Fecha' : 'Date'}</th>
                          <th>{isEs ? 'Blancas' : 'White'}</th>
                          <th>{isEs ? 'Negras' : 'Black'}</th>
                          <th>{isEs ? 'Resultado' : 'Result'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {h2h.matchups.map((m) => (
                          <tr key={m.id}>
                            <td className="align-left">
                              {m.gameId ? (
                                <Link to={`/analysis?game=${m.gameId}`} className="text-link">
                                  {m.event}
                                </Link>
                              ) : m.tournamentId ? (
                                <Link to={`/tournament/${m.tournamentId}`} className="text-link">
                                  {m.event} {m.round ? `(R${m.round})` : ''}
                                </Link>
                              ) : (
                                m.event
                              )}
                            </td>
                            <td>{formatDate(m.date, locale)}</td>
                            <td>{m.whiteName.split(',')[0]}</td>
                            <td>{m.blackName.split(',')[0]}</td>
                            <td>
                              <strong>{m.result}</strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="empty-copy">
                    {isEs
                      ? 'No se registran partidas directas entre ambos jugadores en PGNs ni tablas cruzadas.'
                      : 'No direct games recorded between these two players in PGNs or crosstables.'}
                  </p>
                )}
              </section>

              <section className="coach-card">
                <div className="coach-card__head">
                  <h3>
                    <Trophy size={17} /> {isEs ? 'Torneos en común' : 'Shared tournaments'}
                  </h3>
                  <span className="soft-badge">{sharedTournaments.length}</span>
                </div>
                {sharedTournaments.length ? (
                  <div className="table-scroll">
                    <table className="compare-table">
                      <thead>
                        <tr>
                          <th className="align-left">{isEs ? 'Torneo' : 'Tournament'}</th>
                          <th>{isEs ? 'Fecha' : 'Date'}</th>
                          <th>{dataA.player.name.split(',')[0]}</th>
                          <th>{dataB.player.name.split(',')[0]}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sharedTournaments.map((item) => {
                          const unstarted = isTournamentUnstarted(item.tournament)
                          return (
                            <tr key={item.tournament.id}>
                              <td className="align-left">
                                <Link to={`/tournament/${item.tournament.id}`} className="text-link">
                                  {item.tournament.name}
                                </Link>
                                {unstarted ? (
                                  <span className="soft-badge" style={{ marginLeft: 8 }}>
                                    {isEs ? 'Lista inicial' : 'Starting rank'}
                                  </span>
                                ) : null}
                              </td>
                              <td>{formatDate(item.tournament.dateText, locale)}</td>
                              <td>
                                {unstarted
                                  ? `${isEs ? 'Preclasif.' : 'Seed'} #${item.rankA ?? '—'}`
                                  : `#${item.rankA ?? '—'} (${item.ptsA ?? '—'} pts)`}
                              </td>
                              <td>
                                {unstarted
                                  ? `${isEs ? 'Preclasif.' : 'Seed'} #${item.rankB ?? '—'}`
                                  : `#${item.rankB ?? '—'} (${item.ptsB ?? '—'} pts)`}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="empty-copy">
                    {isEs
                      ? 'No han coincidido en los mismos torneos importados.'
                      : 'No shared imported tournaments yet.'}
                  </p>
                )}
              </section>

              <section className="ai-coach-panel">
                <div className="ai-coach-head">
                  <div>
                    <span className="kicker">
                      <Sparkles size={13} /> OpenRouter · {isEs ? 'Comparativa IA' : 'AI Comparison'}
                    </span>
                    <h2>{isEs ? 'Análisis comparativo del Entrenador IA' : 'AI Coach Comparison'}</h2>
                  </div>
                  <div className="ai-coach-head__actions">
                    {combinedHtml ? (
                      <button
                        type="button"
                        className="button button--outline button--sm"
                        onClick={() =>
                          exportStandaloneHtmlReport(
                            `Comparativa - ${dataA.player.name} vs ${dataB.player.name}`,
                            combinedHtml
                          )
                        }
                      >
                        <Download size={14} /> {isEs ? 'Descargar HTML' : 'Download HTML'}
                      </button>
                    ) : null}
                    {turns.length > 0 && !busy ? (
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => persistTurns([])}
                        aria-label={isEs ? 'Limpiar' : 'Clear'}
                      >
                        <Trash2 size={15} />
                      </button>
                    ) : null}
                  </div>
                </div>

                <AiStatusStrip
                  apiKey={apiKey}
                  onApiKeyChange={setApiKey}
                  model={model}
                  onModelChange={setModel}
                  disabled={busy}
                  forceOpen={showKeyConfig}
                  onForceOpenChange={setShowKeyConfig}
                />

                <div className="ai-coach-launch">
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={busy}
                    onClick={() => sendCompare('', true)}
                  >
                    {busy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
                    {turns.length > 0
                      ? isEs
                        ? 'Regenerar comparativa IA'
                        : 'Regenerate AI comparison'
                      : isEs
                        ? 'Comparar con Entrenador IA (HTML)'
                        : 'Compare with AI Coach (HTML)'}
                  </button>
                  {busy ? (
                    <button
                      type="button"
                      className="button button--outline button--sm"
                      onClick={() => abortRef.current?.abort()}
                    >
                      <Square size={14} /> {isEs ? 'Detener' : 'Stop'}
                    </button>
                  ) : null}
                </div>

                {toolStatus ? (
                  <p className="ai-tool-status" role="status">
                    <LoaderCircle size={14} className="spin" /> {toolStatus}
                  </p>
                ) : null}

                {turns.length > 0 || streamingText ? (
                  <div className="ai-thread">
                    {turns.map((t) =>
                      t.role === 'user' ? (
                        <div className="ai-user-bubble" key={t.id}>
                          <span>{t.userText}</span>
                        </div>
                      ) : (
                        <div className="ai-assistant-block" key={t.id}>
                          {t.model ? (
                            <div className="ai-model-badge">
                              <Sparkles size={12} />
                              <span>
                                {isEs ? 'Generado con' : 'Generated with'} <strong>{t.model}</strong>
                              </span>
                            </div>
                          ) : null}
                          <div className="ai-html-report" dangerouslySetInnerHTML={{ __html: t.html ?? '' }} />
                        </div>
                      )
                    )}
                    {streamingText ? (
                      <div
                        className="ai-html-report is-streaming"
                        dangerouslySetInnerHTML={{ __html: parseAiCoachOutput(streamingText).html }}
                      />
                    ) : null}
                    {!busy && latestSuggestions.length > 0 ? (
                      <div className="ai-suggestions">
                        <span className="filter-label">
                          {isEs ? 'Siguiente paso sugerido' : 'Suggested follow-ups'}
                        </span>
                        <div className="ai-suggestions__list">
                          {latestSuggestions.map((s) => (
                            <button key={s} type="button" className="preset-chip" onClick={() => sendCompare(s, false)}>
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {!busy && turns.length > 0 ? (
                      <form
                        className="ai-chat-form"
                        onSubmit={(e) => {
                          e.preventDefault()
                          if (!question.trim()) return
                          const q = question.trim()
                          setQuestion('')
                          void sendCompare(q, false)
                        }}
                      >
                        <input
                          value={question}
                          onChange={(e) => setQuestion(e.target.value)}
                          placeholder={
                            isEs
                              ? 'Pregunta sobre esta comparativa o un duelo entre ambos…'
                              : 'Ask about this comparison or matchup…'
                          }
                        />
                        <button type="submit" className="button button--primary button--sm" disabled={!question.trim()}>
                          <Send size={14} /> {isEs ? 'Enviar' : 'Send'}
                        </button>
                      </form>
                    ) : null}
                  </div>
                ) : null}
              </section>
            </>
          )}
        </>
      ) : (
        <div className="empty-state empty-state--compact">
          <p>
            {isEs ? 'Selecciona dos jugadores distintos para comparar.' : 'Select two different players to compare.'}
          </p>
        </div>
      )}
    </div>
  )
}
