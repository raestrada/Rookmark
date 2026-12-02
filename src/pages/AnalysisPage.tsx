import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ClipboardPaste,
  Clock3,
  ExternalLink,
  FileUp,
  Library,
  Link2,
  Plus,
  Search,
  Sparkles,
  Square,
  Upload,
  Zap
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { FollowedPlayer, Game, ParsedGame } from '../types'
import { analyzeFullGame, type FullGameAnalysis } from '../engine/analysis'
import {
  computeGameQualityScore,
  detectGameAnomaly,
  detectPlayerSide,
  type GameColorFilter,
  type GameSortOrder
} from '../engine/playerProfile'
import { StockfishEngine } from '../engine/stockfish'
import { buildReplay, parsePgnGames } from '../lib/pgn'
import { fetchLichessGame } from '../lib/lichess'
import { formatDate, normalizeName } from '../lib/utils'
import { Modal } from '../components/Modal'
import { AnalysisWorkspace } from '../components/AnalysisWorkspace'
import { GameListControls } from '../components/GameListControls'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { Pagination, usePagination } from '../components/Pagination'

type ModalKind = 'paste' | 'upload' | 'lichess' | null

const BATCH_DEPTHS = { quick: 8, standard: 12, deep: 16 } as const

export function AnalysisPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('game')
  const [game, setGame] = useState<Game | null>(null)
  const [games, setGames] = useState<Game[]>([])
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [colorFilter, setColorFilter] = useState<GameColorFilter>('all')
  const [sortOrder, setSortOrder] = useState<GameSortOrder>('recent')
  const [onlyPendingFilter, setOnlyPendingFilter] = useState(false)
  const [analyzedIds, setAnalyzedIds] = useState<Set<string>>(() => new Set())
  const [analyses, setAnalyses] = useState<Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>>(
    () => new Map()
  )
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [modal, setModal] = useState<ModalKind>(null)
  const [pgnText, setPgnText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lichessUrl, setLichessUrl] = useState('')
  const [lichessUser, setLichessUser] = useState('')
  const uploadRef = useRef<HTMLInputElement>(null)

  const [batchDepthKey, setBatchDepthKey] = useState<keyof typeof BATCH_DEPTHS>('standard')
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchProgress, setBatchProgress] = useState<{
    gameIndex: number
    totalGames: number
    gameTitle: string
    ply: number
    totalPlies: number
    starting?: boolean
  } | null>(null)
  const engineRef = useRef<StockfishEngine | null>(null)
  const stopRef = useRef(false)

  useEffect(() => {
    const list = db.listGames('', 5000)
    setGames(list)
    setFollowing(db.listFollowing())
    setAnalyzedIds(db.getAnalyzedGameIds())
    setGame(selectedId ? db.getGame(selectedId) : null)
  }, [db, selectedId, revision])

  useEffect(() => {
    return () => {
      stopRef.current = true
      engineRef.current?.destroy()
      engineRef.current = null
    }
  }, [])

  const allowedGameIds = useMemo(() => {
    if (favFilter === 'all') return null
    if (favFilter === 'followed') return db.gameIdsForFollowed()
    return db.gameIdsForPlayer(favFilter)
  }, [db, favFilter, revision])

  const baseFilteredGames = useMemo(() => {
    const tokens = normalizeName(deferredQuery).split(/\s+/).filter(Boolean)
    return games.filter((item) => {
      if (allowedGameIds && !allowedGameIds.has(item.id)) return false
      if (!tokens.length) return true
      const haystack = normalizeName(`${item.white} ${item.black} ${item.event ?? ''} ${item.date ?? ''}`)
      return tokens.every((t) => haystack.includes(t))
    })
  }, [games, deferredQuery, allowedGameIds])

  const selectedFollowedPlayer = useMemo(() => {
    if (favFilter === 'all' || favFilter === 'followed') return null
    return following.find((p) => p.id === favFilter) ?? null
  }, [following, favFilter])

  const pendingInScope = useMemo(
    () => baseFilteredGames.filter((g) => !analyzedIds.has(g.id)),
    [baseFilteredGames, analyzedIds]
  )

  const isFiltered = favFilter !== 'all' || query.trim().length > 0

  const preSortGames = useMemo(() => {
    const list = onlyPendingFilter ? pendingInScope : baseFilteredGames
    if (!selectedFollowedPlayer || colorFilter === 'all') return list
    return list.filter((g) => detectPlayerSide(selectedFollowedPlayer, g) === colorFilter)
  }, [onlyPendingFilter, pendingInScope, baseFilteredGames, selectedFollowedPlayer, colorFilter])

  const colorCounts = useMemo(() => {
    if (!selectedFollowedPlayer) return undefined
    const list = onlyPendingFilter ? pendingInScope : baseFilteredGames
    return {
      all: list.length,
      white: list.filter((g) => detectPlayerSide(selectedFollowedPlayer, g) === 'w').length,
      black: list.filter((g) => detectPlayerSide(selectedFollowedPlayer, g) === 'b').length
    }
  }, [selectedFollowedPlayer, onlyPendingFilter, pendingInScope, baseFilteredGames])

  const allScopeAnalyses = useMemo(() => {
    if (sortOrder === 'recent' || !preSortGames.length) return null
    return db.getGameAnalysesMap(preSortGames.map((g) => g.id))
  }, [db, sortOrder, preSortGames, revision])

  const filteredGames = useMemo(() => {
    if (sortOrder === 'recent' || !allScopeAnalyses) return preSortGames

    const metricsOf = (item: Game) => {
      const cached = allScopeAnalyses.get(item.id)?.analysis
      if (!cached) {
        return { analyzed: false, acc: null, acpl: null, blunders: 0, mistakes: 0, brilliant: 0, plies: null, anomaly: null, outcome: 'unknown' as const }
      }
      const side = selectedFollowedPlayer ? detectPlayerSide(selectedFollowedPlayer, item) : null
      const plies = cached.moves.length
      const anomaly = detectGameAnomaly(plies)
      if (side) {
        const isWhite = side === 'w'
        const cleanRes = item.result.trim()
        const outcome: 'win' | 'draw' | 'loss' | 'unknown' =
          cleanRes === '1/2-1/2' || cleanRes === '½-½'
            ? 'draw'
            : cleanRes === '1-0'
              ? isWhite
                ? 'win'
                : 'loss'
              : cleanRes === '0-1'
                ? isWhite
                  ? 'loss'
                  : 'win'
                : 'unknown'
        return {
          analyzed: true,
          acc: isWhite ? cached.whiteAccuracy : cached.blackAccuracy,
          acpl: isWhite ? cached.whiteAcpl : cached.blackAcpl,
          blunders: isWhite ? cached.whiteBlunders : cached.blackBlunders,
          mistakes: isWhite ? cached.whiteMistakes : cached.blackMistakes,
          brilliant: isWhite ? cached.style?.white.brilliantMoves ?? 0 : cached.style?.black.brilliantMoves ?? 0,
          plies,
          anomaly,
          outcome
        }
      }
      const avgAcc = (cached.whiteAccuracy + cached.blackAccuracy) / 2
      const avgAcpl = (cached.whiteAcpl + cached.blackAcpl) / 2
      const brilliant = (cached.style?.white.brilliantMoves ?? 0) + (cached.style?.black.brilliantMoves ?? 0)
      return {
        analyzed: true,
        acc: avgAcc,
        acpl: avgAcpl,
        blunders: Math.round((cached.whiteBlunders + cached.blackBlunders) / 2),
        mistakes: Math.round((cached.whiteMistakes + cached.blackMistakes) / 2),
        brilliant,
        plies,
        anomaly,
        outcome: 'unknown' as const
      }
    }

    const scoreOf = (item: Game) => {
      const m = metricsOf(item)
      return computeGameQualityScore({
        analyzed: m.analyzed,
        accuracy: m.acc,
        acpl: m.acpl,
        blunders: m.blunders,
        mistakes: m.mistakes,
        brilliantMoves: m.brilliant,
        outcome: m.outcome,
        plies: m.plies,
        anomaly: m.anomaly
      })
    }

    return [...preSortGames].sort((a, b) => {
      if (sortOrder === 'best') return scoreOf(b) - scoreOf(a)
      const ma = metricsOf(a)
      const mb = metricsOf(b)
      if (sortOrder === 'accuracy') {
        const aa = ma.analyzed && !ma.anomaly ? ma.acc ?? -1 : -1
        const bb = mb.analyzed && !mb.anomaly ? mb.acc ?? -1 : -1
        return bb - aa
      }
      const diff = mb.brilliant - ma.brilliant
      if (diff !== 0) return diff
      return (mb.acc ?? -1) - (ma.acc ?? -1)
    })
  }, [preSortGames, sortOrder, allScopeAnalyses, selectedFollowedPlayer])

  const gamesPager = usePagination(
    filteredGames,
    12,
    `${favFilter}:${colorFilter}:${sortOrder}:${query}:${onlyPendingFilter ? 'p' : 'a'}`
  )

  const runBatchPending = async () => {
    if (!pendingInScope.length || batchRunning) return
    const queue = [...pendingInScope]
    const depth = BATCH_DEPTHS[batchDepthKey]
    setBatchRunning(true)
    stopRef.current = false
    setBatchProgress({
      gameIndex: 1,
      totalGames: queue.length,
      gameTitle: `${queue[0].white} vs ${queue[0].black}`,
      ply: 0,
      totalPlies: 1,
      starting: true
    })

    const engine = new StockfishEngine()
    engineRef.current = engine
    let completed = 0

    try {
      await engine.init()
      for (let i = 0; i < queue.length; i += 1) {
        if (stopRef.current) break
        const target = queue[i]
        let replay
        try {
          replay = buildReplay(target.pgn)
        } catch {
          continue
        }
        const gameTitle = `${target.white} vs ${target.black}`
        setBatchProgress({
          gameIndex: i + 1,
          totalGames: queue.length,
          gameTitle,
          ply: 0,
          totalPlies: Math.max(1, replay.positions.length)
        })

        const result = await analyzeFullGame(
          engine,
          replay,
          depth,
          (current, total) => {
            setBatchProgress({
              gameIndex: i + 1,
              totalGames: queue.length,
              gameTitle,
              ply: current,
              totalPlies: Math.max(1, total)
            })
          },
          () => stopRef.current
        )
        if (stopRef.current) break
        await db.saveGameAnalysis(target.id, depth, result)
        completed += 1
        setAnalyzedIds((prev) => {
          const next = new Set(prev)
          next.add(target.id)
          return next
        })
        setAnalyses((prev) => {
          const next = new Map(prev)
          next.set(target.id, { depth, analyzedAt: new Date().toISOString(), analysis: result })
          return next
        })
      }

      refresh()
      if (completed > 0) {
        showToast(
          isEs
            ? `${completed} ${completed === 1 ? 'partida analizada' : 'partidas analizadas'} y guardadas en SQLite.`
            : `${completed} ${completed === 1 ? 'game analyzed' : 'games analyzed'} and saved to SQLite.`,
          'success'
        )
      }
    } catch (reason) {
      console.error(reason)
      showToast(isEs ? 'No se pudo completar el análisis en lote.' : 'Batch analysis failed.', 'error')
    } finally {
      engine.destroy()
      engineRef.current = null
      setBatchRunning(false)
      setBatchProgress(null)
    }
  }

  const stopBatch = () => {
    stopRef.current = true
    engineRef.current?.stop()
  }

  useEffect(() => {
    const ids = gamesPager.pagedItems.map((g) => g.id)
    setAnalyses(ids.length ? db.getGameAnalysesMap(ids) : new Map())
  }, [db, gamesPager.pagedItems, revision])

  const closeModal = () => {
    if (busy) return
    setModal(null)
    setError(null)
    setPgnText('')
  }

  const openGame = (id: string) => {
    setGame(db.getGame(id))
    setParams({ game: id })
  }

  const saveImportedPgn = async (text: string, source: string, lichessId: string | null = null, single?: ParsedGame) => {
    let parsedGames = single ? [single] : parsePgnGames(text, source, lichessId).games
    if (!parsedGames.length) throw new Error('empty')
    let firstId: string | null = null
    let duplicates = 0
    let added = 0
    for (const parsed of parsedGames) {
      const result = await db.saveGame(parsed)
      if (result.duplicate) duplicates += 1
      else added += 1
      if (!firstId) firstId = result.id
    }
    refresh()
    if (added > 0) showToast(intl.formatMessage({ id: 'analysis.pgnImported' }), 'success')
    if (duplicates > 0) {
      showToast(
        intl.formatMessage({ id: 'analysis.duplicatesSkipped' }, { count: duplicates }),
        'info'
      )
    }
    if (firstId) openGame(firstId)
    return added
  }

  const importPasted = async () => {
    if (!pgnText.trim()) return
    setBusy(true)
    setError(null)
    try {
      await saveImportedPgn(pgnText, 'pgn')
      closeModal()
    } catch (reason) {
      console.error(reason)
      setError(intl.formatMessage({ id: 'errors.parseFailed' }))
    } finally {
      setBusy(false)
    }
  }

  const importUploaded = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      await saveImportedPgn(await file.text(), 'pgn')
      closeModal()
    } catch (reason) {
      console.error(reason)
      setError(intl.formatMessage({ id: 'errors.parseFailed' }))
    } finally {
      setBusy(false)
    }
  }

  const loadLichessUrl = async () => {
    setBusy(true)
    setError(null)
    try {
      const { game: lichessGame } = await fetchLichessGame(lichessUrl)
      await saveImportedPgn(lichessGame.pgn, 'lichess', lichessGame.lichessId, lichessGame)
      closeModal()
    } catch (reason) {
      const message = (reason as Error)?.message
      setError(
        intl.formatMessage({
          id:
            message === 'invalid-lichess'
              ? 'errors.invalidLichess'
              : message === 'lichess-not-found' || message === 'lichess-game-not-found'
                ? 'errors.noGames'
                : 'errors.fetchFailed'
        })
      )
    } finally {
      setBusy(false)
    }
  }

  const deleteGame = async () => {
    if (!game) return
    if (!window.confirm(intl.formatMessage({ id: 'analysis.deleteGameConfirm' }))) return
    await db.deleteGame(game.id)
    refresh()
    showToast(intl.formatMessage({ id: 'analysis.deleteGameDone' }), 'success')
    setGame(null)
    setParams({})
  }

  return (
    <div className="page">
      {!game ? (
        <>
          <header className="page-header">
            <div>
              <span className="kicker">
                <Sparkles size={13} /> Stockfish WASM
              </span>
              <h1>{intl.formatMessage({ id: 'analysis.title' })}</h1>
              <p>{intl.formatMessage({ id: 'analysis.subtitle' })}</p>
            </div>
          </header>

          <section className="analysis-launch-grid">
            <button className="launch-card launch-card--accent" onClick={() => setModal('upload')}>
              <span className="launch-card__icon"><FileUp size={23} /></span>
              <strong>{intl.formatMessage({ id: 'analysis.upload' })}</strong>
              <span>.pgn · {intl.formatMessage({ id: 'common.localOnly' })}</span>
            </button>
            <button className="launch-card" onClick={() => setModal('paste')}>
              <span className="launch-card__icon"><ClipboardPaste size={23} /></span>
              <strong>{intl.formatMessage({ id: 'analysis.paste' })}</strong>
              <span>PGN · {intl.formatMessage({ id: 'common.localOnly' })}</span>
            </button>
            <button className="launch-card" onClick={() => setModal('lichess')}>
              <span className="launch-card__icon"><Link2 size={23} /></span>
              <strong>{intl.formatMessage({ id: 'analysis.fromLichess' })}</strong>
              <span>lichess.org</span>
            </button>
          </section>

          <section className="library-section">
            <div className="section-heading">
              <div>
                <span className="kicker">{intl.formatMessage({ id: 'analysis.library' })}</span>
                <h2>{intl.formatMessage({ id: 'analysis.savedGames' })}</h2>
              </div>
              <span className="result-count">{games.length}</span>
            </div>

            {games.length > 0 && (batchRunning || pendingInScope.length > 0) ? (
              <section className="batch-bar" style={{ marginBottom: '1rem' }}>
                <div className="batch-bar__info">
                  <span className="kicker">
                    <Zap size={13} /> Stockfish WASM · {isEs ? 'Atajo de análisis en lote' : 'Batch analysis shortcut'}
                  </span>
                  <strong>
                    {batchRunning && batchProgress
                      ? batchProgress.starting
                        ? isEs
                          ? `Iniciando Stockfish WASM (${batchProgress.totalGames} pendientes)...`
                          : `Starting Stockfish WASM (${batchProgress.totalGames} pending)...`
                        : isEs
                          ? `Analizando partida ${batchProgress.gameIndex} de ${batchProgress.totalGames} · Jugada ${batchProgress.ply}/${batchProgress.totalPlies}`
                          : `Analyzing game ${batchProgress.gameIndex} of ${batchProgress.totalGames} · Move ${batchProgress.ply}/${batchProgress.totalPlies}`
                      : isEs
                        ? `${pendingInScope.length} ${pendingInScope.length === 1 ? 'partida pendiente' : 'partidas pendientes'} por analizar${isFiltered ? ' en el filtro actual' : ' en toda la biblioteca'}`
                        : `${pendingInScope.length} pending ${pendingInScope.length === 1 ? 'game' : 'games'} to analyze${isFiltered ? ' in current filter' : ' across the library'}`}
                  </strong>
                  {batchRunning && batchProgress ? (
                    <>
                      <small>{batchProgress.gameTitle}</small>
                      <div className="progress-track">
                        <span
                          style={{
                            width: `${
                              batchProgress.starting
                                ? 4
                                : Math.max(
                                    2,
                                    (((batchProgress.gameIndex - 1) +
                                      batchProgress.ply / Math.max(1, batchProgress.totalPlies)) /
                                      Math.max(1, batchProgress.totalGames)) *
                                      100
                                  )
                            }%`
                          }}
                        />
                      </div>
                    </>
                  ) : (
                    <small>
                      {isEs
                        ? 'Analiza automáticamente todas las partidas sin evaluación Stockfish y las guarda una por una en SQLite.'
                        : 'Automatically analyzes all unanalyzed games with Stockfish and saves each one to SQLite.'}
                    </small>
                  )}
                </div>

                <div className="batch-bar__controls">
                  {!batchRunning ? (
                    <>
                      <label className="depth-select">
                        <span>{intl.formatMessage({ id: 'analysis.depth' })}</span>
                        <select
                          value={batchDepthKey}
                          onChange={(e) => setBatchDepthKey(e.target.value as keyof typeof BATCH_DEPTHS)}
                        >
                          <option value="quick">{intl.formatMessage({ id: 'analysis.quick' })} · 8</option>
                          <option value="standard">{intl.formatMessage({ id: 'analysis.standard' })} · 12</option>
                          <option value="deep">{intl.formatMessage({ id: 'analysis.deep' })} · 16</option>
                        </select>
                      </label>
                      <button
                        type="button"
                        className="button button--primary"
                        onClick={runBatchPending}
                        disabled={pendingInScope.length === 0}
                      >
                        <Zap size={16} />
                        {isEs
                          ? `Analizar pendientes (${pendingInScope.length})`
                          : `Analyze pending (${pendingInScope.length})`}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="button button--outline" onClick={stopBatch}>
                      <Square size={15} /> {intl.formatMessage({ id: 'analysis.stop' })}
                    </button>
                  )}
                </div>
              </section>
            ) : null}

            <div className="toolbar">
              <label className="search-field">
                <Search size={18} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={intl.formatMessage({ id: 'analysis.searchLocal' })}
                />
              </label>
              <label className="batch-toggle">
                <input
                  type="checkbox"
                  checked={onlyPendingFilter}
                  onChange={(event) => setOnlyPendingFilter(event.target.checked)}
                />
                <span>
                  {isEs ? 'Solo pendientes' : 'Pending only'} ({pendingInScope.length})
                </span>
              </label>
              <span className="result-count">{filteredGames.length}</span>
            </div>

            <PlayerFilterBar following={following} value={favFilter} onChange={setFavFilter} />

            {games.length > 0 ? (
              <GameListControls
                colorFilter={colorFilter}
                onColorChange={setColorFilter}
                sortOrder={sortOrder}
                onSortChange={setSortOrder}
                showColorFilter={Boolean(selectedFollowedPlayer)}
                counts={colorCounts}
              />
            ) : null}

            {filteredGames.length ? (
              <>
              <div className="game-library">
                {gamesPager.pagedItems.map((savedGame) => {
                  const cached = analyses.get(savedGame.id)
                  const whiteAcc = cached ? Math.round(cached.analysis.whiteAccuracy) : null
                  const blackAcc = cached ? Math.round(cached.analysis.blackAccuracy) : null
                  const eco = cached?.analysis.opening?.eco ?? null
                  const openingTitle = cached?.analysis.opening?.name ?? undefined
                  const totalBrilliant =
                    (cached?.analysis.style?.white.brilliantMoves ?? 0) +
                    (cached?.analysis.style?.black.brilliantMoves ?? 0)
                  return (
                  <div className="game-library__row" key={savedGame.id}>
                    <button className="game-library__main" onClick={() => openGame(savedGame.id)}>
                      <div className="game-library__players">
                        <span className="game-side-dot game-side-dot--white" />
                        <strong>{savedGame.white}</strong>
                        <span className="vs">vs</span>
                        <strong>{savedGame.black}</strong>
                      </div>
                      <div className="game-library__meta">
                        <span>{savedGame.event ?? 'PGN'}</span>
                        <span>{savedGame.date ? formatDate(savedGame.date, locale) : ''}</span>
                        {eco ? (
                          <span className="soft-badge" title={openingTitle}>
                            {eco}
                          </span>
                        ) : null}
                        {cached && whiteAcc !== null && blackAcc !== null ? (
                          <span className="snapshot-status is-final" title={`Stockfish D${cached.depth}`}>
                            {whiteAcc}% / {blackAcc}%
                          </span>
                        ) : (
                          <span className="snapshot-status is-partial">
                            <Clock3 size={11} /> {isEs ? 'Pendiente' : 'Pending'}
                          </span>
                        )}
                        {totalBrilliant > 0 ? <span className="move-glyph move-glyph--best">!! {totalBrilliant}</span> : null}
                        <span className="soft-badge">{savedGame.result}</span>
                        {savedGame.lichessId ? <span className="soft-badge">Lichess</span> : null}
                      </div>
                    </button>
                    <DeleteGameButton
                      gameId={savedGame.id}
                      gameLabel={`${savedGame.white} vs ${savedGame.black}`}
                      className="game-library__delete"
                      disabled={batchRunning}
                    />
                  </div>
                  )
                })}
              </div>
              <Pagination
                page={gamesPager.page}
                totalPages={gamesPager.totalPages}
                totalItems={gamesPager.totalItems}
                pageSize={gamesPager.pageSize}
                onPageChange={gamesPager.setPage}
                onPageSizeChange={gamesPager.setPageSize}
              />
              </>
            ) : (
              <div className="empty-state empty-state--compact">
                <Library size={28} />
                <p>{games.length ? intl.formatMessage({ id: 'analysis.noGames' }) : intl.formatMessage({ id: 'analysis.noSaved' })}</p>
                <button className="button button--primary" onClick={() => setModal('paste')}>
                  <Plus size={16} /> {intl.formatMessage({ id: 'analysis.paste' })}
                </button>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <button className="back-link" onClick={() => setParams({})}>
            <ArrowLeft size={16} />
            {intl.formatMessage({ id: 'analysis.library' })}
          </button>
          <AnalysisWorkspace game={game} onDelete={deleteGame} />
        </>
      )}

      <Modal
        open={modal === 'paste'}
        title={intl.formatMessage({ id: 'analysis.paste' })}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        footer={
          <>
            <button className="button button--ghost" onClick={closeModal} disabled={busy}>
              {intl.formatMessage({ id: 'common.cancel' })}
            </button>
            <button className="button button--primary" onClick={importPasted} disabled={busy || !pgnText.trim()}>
              {busy ? intl.formatMessage({ id: 'common.loading' }) : intl.formatMessage({ id: 'analysis.load' })}
            </button>
          </>
        }
      >
        <textarea
          className="pgn-textarea"
          value={pgnText}
          onChange={(event) => setPgnText(event.target.value)}
          placeholder={'[Event "My tournament"]\n[White "Player A"]\n[Black "Player B"]\n\n1. e4 e5 2. Nf3 Nc6 …'}
          rows={14}
          spellCheck={false}
        />
        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
        <p className="privacy-note">{intl.formatMessage({ id: 'analysis.localEngine' })}</p>
      </Modal>

      <Modal
        open={modal === 'upload'}
        title={intl.formatMessage({ id: 'analysis.upload' })}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
      >
        <button className="drop-zone" onClick={() => uploadRef.current?.click()} type="button">
          <Upload size={28} />
          <strong>{intl.formatMessage({ id: 'import.dropTitle' })}</strong>
          <span>PGN</span>
          <input
            ref={uploadRef}
            hidden
            type="file"
            accept=".pgn,application/x-chess-pgn,text/plain"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              void importUploaded(file)
            }}
          />
        </button>
        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
      </Modal>

      <Modal
        open={modal === 'lichess'}
        title={intl.formatMessage({ id: 'analysis.fromLichess' })}
        onClose={closeModal}
        closeLabel={intl.formatMessage({ id: 'common.close' })}
        wide
      >
        <div className="lichess-import-grid">
          <div>
            <label className="field">
              <span>{intl.formatMessage({ id: 'analysis.gameUrl' })}</span>
              <div className="inline-field">
                <input
                  value={lichessUrl}
                  onChange={(event) => setLichessUrl(event.target.value)}
                  placeholder="https://lichess.org/abcdefgh"
                  inputMode="url"
                />
                <button className="button button--primary button--sm" onClick={loadLichessUrl} disabled={busy || !lichessUrl.trim()}>
                  {intl.formatMessage({ id: 'analysis.fetch' })}
                </button>
              </div>
            </label>
            <div className="or-divider"><span>—</span></div>
            <label className="field">
              <span>{intl.formatMessage({ id: 'analysis.username' })}</span>
              <div className="inline-field">
                <input
                  value={lichessUser}
                  onChange={(event) => setLichessUser(event.target.value)}
                  placeholder="username"
                  autoCapitalize="none"
                />
                <a
                  className={`button button--outline button--sm ${!lichessUser.trim() ? 'is-disabled' : ''}`}
                  href={lichessUser.trim() ? `https://lichess.org/@/${encodeURIComponent(lichessUser.trim().replace(/^@/, ''))}` : undefined}
                  target="_blank"
                  rel="noreferrer"
                  aria-disabled={!lichessUser.trim()}
                  onClick={(event) => !lichessUser.trim() && event.preventDefault()}
                >
                  {intl.formatMessage({ id: 'analysis.openProfile' })} <ExternalLink size={14} />
                </a>
              </div>
            </label>
          </div>
          <div className="lichess-results">
            <span className="filter-label">{intl.formatMessage({ id: 'analysis.username' })}</span>
            <p className="muted lichess-help">{intl.formatMessage({ id: 'analysis.profileHelp' })}</p>
          </div>
        </div>
        {error ? <div className="inline-alert inline-alert--error">{error}</div> : null}
        <p className="privacy-note">{intl.formatMessage({ id: 'settings.privacyCopy' })}</p>
      </Modal>
    </div>
  )
}
