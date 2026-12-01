import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ClipboardPaste,
  ExternalLink,
  FileUp,
  Library,
  Link2,
  Plus,
  Search,
  Sparkles,
  Upload
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import type { FollowedPlayer, Game, ParsedGame } from '../types'
import type { FullGameAnalysis } from '../engine/analysis'
import { parsePgnGames } from '../lib/pgn'
import { fetchLichessGame } from '../lib/lichess'
import { formatDate, normalizeName } from '../lib/utils'
import { Modal } from '../components/Modal'
import { AnalysisWorkspace } from '../components/AnalysisWorkspace'
import { PlayerFilterBar, type FavoriteFilterValue } from '../components/PlayerFilterBar'
import { DeleteGameButton } from '../components/DeleteGameButton'
import { Pagination, usePagination } from '../components/Pagination'

type ModalKind = 'paste' | 'upload' | 'lichess' | null

export function AnalysisPage() {
  const intl = useIntl()
  const { locale } = useLocale()
  const { db, revision, refresh } = useDatabase()
  const { showToast } = useToast()
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('game')
  const [game, setGame] = useState<Game | null>(null)
  const [games, setGames] = useState<Game[]>([])
  const [following, setFollowing] = useState<FollowedPlayer[]>([])
  const [favFilter, setFavFilter] = useState<FavoriteFilterValue>('all')
  const [analyses, setAnalyses] = useState<Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>>(
    () => new Map()
  )
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState<ModalKind>(null)
  const [pgnText, setPgnText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lichessUrl, setLichessUrl] = useState('')
  const [lichessUser, setLichessUser] = useState('')
  const uploadRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const list = db.listGames('', 5000)
    setGames(list)
    setFollowing(db.listFollowing())
    setGame(selectedId ? db.getGame(selectedId) : null)
  }, [db, selectedId, revision])

  const allowedGameIds = useMemo(() => {
    if (favFilter === 'all') return null
    if (favFilter === 'followed') return db.gameIdsForFollowed()
    return db.gameIdsForPlayer(favFilter)
  }, [db, favFilter, revision])

  const filteredGames = useMemo(() => {
    const tokens = normalizeName(query).split(/\s+/).filter(Boolean)
    return games.filter((item) => {
      if (allowedGameIds && !allowedGameIds.has(item.id)) return false
      if (!tokens.length) return true
      const haystack = normalizeName(`${item.white} ${item.black} ${item.event ?? ''} ${item.date ?? ''}`)
      return tokens.every((t) => haystack.includes(t))
    })
  }, [games, query, allowedGameIds])

  const gamesPager = usePagination(filteredGames, 20, `${favFilter}:${query}`)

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

            <div className="toolbar">
              <label className="search-field">
                <Search size={18} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={intl.formatMessage({ id: 'analysis.searchLocal' })}
                />
              </label>
              <span className="result-count">{filteredGames.length}</span>
            </div>

            <PlayerFilterBar following={following} value={favFilter} onChange={setFavFilter} />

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
                        ) : null}
                        {totalBrilliant > 0 ? <span className="move-glyph move-glyph--best">!! {totalBrilliant}</span> : null}
                        <span className="soft-badge">{savedGame.result}</span>
                        {savedGame.lichessId ? <span className="soft-badge">Lichess</span> : null}
                      </div>
                    </button>
                    <DeleteGameButton
                      gameId={savedGame.id}
                      gameLabel={`${savedGame.white} vs ${savedGame.black}`}
                      className="game-library__delete"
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
