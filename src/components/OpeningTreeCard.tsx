import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, GitBranch, RotateCcw, Undo2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useLocale } from '../contexts/LocaleContext'
import type { FollowedPlayer, Game } from '../types'
import {
  buildPlayerOpeningTreeAsync,
  getOpeningTreePath,
  type OpeningColorFilter,
  type OpeningTreeNode
} from '../engine/openingTree'
import { paintFrame } from '../lib/asyncYield'
import { Chessboard } from './Chessboard'
import { LoadingState } from './LoadingState'
import { formatDate } from '../lib/utils'

interface OpeningTreeCardProps {
  player: Pick<FollowedPlayer, 'name' | 'normalizedName'>
  games: Game[]
}

export function OpeningTreeCard({ player, games }: OpeningTreeCardProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const [colorFilter, setColorFilter] = useState<OpeningColorFilter>('all')
  const [pathSans, setPathSans] = useState<string[]>([])
  const [tree, setTree] = useState<OpeningTreeNode | null>(null)
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setProgress(games.length ? { done: 0, total: games.length } : null)
    void (async () => {
      try {
        await paintFrame()
        if (!active || controller.signal.aborted) return
        const next = await buildPlayerOpeningTreeAsync(player, games, colorFilter, 16, {
          signal: controller.signal,
          onProgress: (done, total) => {
            if (active) setProgress({ done, total })
          }
        })
        if (!active) return
        setTree(next)
        setLoading(false)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [player, games, colorFilter])

  const { node, trail } = useMemo(
    () =>
      tree
        ? getOpeningTreePath(tree, pathSans)
        : {
            node: {
              san: 'root',
              from: null,
              to: null,
              fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
              ply: 0,
              games: 0,
              wins: 0,
              draws: 0,
              losses: 0,
              scorePercent: 0,
              sampleGames: [],
              children: []
            },
            trail: []
          },
    [tree, pathSans]
  )

  const changeColor = (next: OpeningColorFilter) => {
    setColorFilter(next)
    setPathSans([])
  }

  const lastMove = node.from && node.to ? { from: node.from, to: node.to } : null
  const orientation = colorFilter === 'b' ? 'black' : 'white'

  return (
    <article className="coach-card opening-tree-card">
      <div className="coach-card__head">
        <div>
          <h3>
            <GitBranch size={17} /> {isEs ? 'Árbol interactivo de aperturas' : 'Interactive opening tree'}
          </h3>
          <p className="muted chart-sub">
            {isEs
              ? 'Explora jugada a jugada sus líneas reales en PGN para preparar aperturas o defensas.'
              : 'Explore their real PGN lines move by move to prepare openings or defenses.'}
          </p>
        </div>
        <div className="player-filter-bar" role="group" aria-label={isEs ? 'Color' : 'Color'}>
          {(
            [
              { key: 'all', label: isEs ? 'Todas' : 'All' },
              { key: 'w', label: isEs ? 'Blancas' : 'White' },
              { key: 'b', label: isEs ? 'Negras' : 'Black' }
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              className={`filter-pill ${colorFilter === item.key ? 'is-active' : ''}`}
              onClick={() => changeColor(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {loading || !tree ? (
        <LoadingState
          compact
          title={isEs ? 'Construyendo árbol de aperturas...' : 'Building opening tree...'}
          subtitle={isEs ? `Procesando ${games.length} partidas PGN.` : `Processing ${games.length} PGN games.`}
          progress={progress ? { current: progress.done, total: progress.total } : undefined}
        />
      ) : tree.games === 0 ? (
        <p className="empty-copy">
          {isEs
            ? 'No hay partidas PGN con este filtro de color para construir el árbol.'
            : 'No PGN games match this color filter to build the opening tree.'}
        </p>
      ) : (
        <div className="opening-tree-layout">
          <div className="opening-tree-board">
            <Chessboard
              fen={node.fen}
              lastMove={lastMove}
              orientation={orientation}
              showFlipButton
            />
            <div className="opening-tree-nav">
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => setPathSans([])}
                disabled={trail.length === 0}
              >
                <RotateCcw size={14} /> {isEs ? 'Inicio' : 'Reset'}
              </button>
              <button
                type="button"
                className="button button--outline button--sm"
                onClick={() => setPathSans((prev) => prev.slice(0, -1))}
                disabled={trail.length === 0}
              >
                <Undo2 size={14} /> {isEs ? 'Atrás' : 'Back'}
              </button>
            </div>
          </div>

          <div className="opening-tree-panel">
            <div className="opening-tree-crumbs">
              <button
                type="button"
                className={`crumb-chip ${trail.length === 0 ? 'is-active' : ''}`}
                onClick={() => setPathSans([])}
              >
                {isEs ? 'Posición inicial' : 'Start'} ({tree.games})
              </button>
              {trail.map((step, idx) => {
                const moveNum = Math.floor((step.ply - 1) / 2) + 1
                const prefix = step.ply % 2 === 1 ? `${moveNum}. ` : `${moveNum}... `
                return (
                  <button
                    key={`${step.ply}-${step.san}`}
                    type="button"
                    className={`crumb-chip ${idx === trail.length - 1 ? 'is-active' : ''}`}
                    onClick={() => setPathSans(trail.slice(0, idx + 1).map((s) => s.san))}
                  >
                    {prefix}
                    {step.san}
                  </button>
                )
              })}
            </div>

            {node.children.length > 0 ? (
              <div className="table-scroll">
                <table className="repertoire-table opening-tree-table">
                  <thead>
                    <tr>
                      <th className="align-left">{isEs ? 'Jugada' : 'Move'}</th>
                      <th>{isEs ? 'Part.' : 'G'}</th>
                      <th>Score</th>
                      <th className="align-left">{isEs ? 'V / E / D' : 'W / D / L'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {node.children.map((child) => {
                      const moveNum = Math.floor((child.ply - 1) / 2) + 1
                      const label = `${child.ply % 2 === 1 ? `${moveNum}. ` : `${moveNum}... `}${child.san}`
                      const total = Math.max(1, child.wins + child.draws + child.losses)
                      const wPct = Math.round((child.wins / total) * 100)
                      const dPct = Math.round((child.draws / total) * 100)
                      const lPct = Math.max(0, 100 - wPct - dPct)
                      return (
                        <tr
                          key={child.san}
                          className="opening-tree-row"
                          onClick={() => setPathSans([...trail.map((s) => s.san), child.san])}
                        >
                          <td className="align-left">
                            <strong>{label}</strong>
                          </td>
                          <td>{child.games}</td>
                          <td>
                            <strong>{child.scorePercent}%</strong>
                          </td>
                          <td className="align-left">
                            <div className="wdl-bar" title={`${child.wins}V · ${child.draws}E · ${child.losses}D`}>
                              <span className="wdl-w" style={{ width: `${wPct}%` }} />
                              <span className="wdl-d" style={{ width: `${dPct}%` }} />
                              <span className="wdl-l" style={{ width: `${lPct}%` }} />
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty-copy">
                {isEs ? 'Fin de la línea registrada en sus PGNs.' : 'End of recorded PGN line.'}
              </p>
            )}

            {node.sampleGames.length > 0 ? (
              <div className="opening-tree-samples">
                <small className="muted">
                  {isEs ? 'Partidas en esta posición:' : 'Games reaching this position:'}
                </small>
                <div className="opening-sample-list">
                  {node.sampleGames.map((g) => (
                    <Link key={g.id} to={`/analysis?game=${g.id}`} className="opening-sample-item">
                      <span>
                        <strong>{g.white}</strong> vs <strong>{g.black}</strong>
                      </span>
                      <span className="opening-sample-meta">
                        {g.date ? formatDate(g.date, locale) : ''} · <span className="soft-badge">{g.result}</span>{' '}
                        <ArrowRight size={13} />
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </article>
  )
}
