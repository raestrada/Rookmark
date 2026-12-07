import { useEffect, useId, useMemo, useState } from 'react'
import { Download, FileDown } from 'lucide-react'
import { Modal } from './Modal'
import type { FollowedPlayer, PlayerClub } from '../types'
import type { PlayerCoachingProfile } from '../engine/playerProfile'
import type { TournamentHistoryPoint } from '../engine/tournamentProfile'
import type { CombinedEloEstimate, PlayerFideProfile } from '../lib/fide'
import { downloadPlayerPgns, downloadPlayerProfileHtml } from '../lib/playerExport'
import { normalizeName } from '../lib/utils'

interface PlayerExportDialogProps {
  open: boolean
  onClose: () => void
  player: FollowedPlayer
  fide: PlayerFideProfile | null
  clubs: PlayerClub[]
  tournaments: TournamentHistoryPoint[]
  profile: PlayerCoachingProfile
  combinedElo: CombinedEloEstimate
  locale: string
  isEs: boolean
}

type PgnScope = 'all' | 'tournament'
type PgnColor = 'all' | 'w' | 'b'

interface TournamentOption {
  id: string
  name: string
  dateText: string | null
  count: number
}

/**
 * Games linked from individual PGNs often have no tournament row but keep
 * their [Event] header. Group by tournament id when available and otherwise
 * by normalized event name so "one tournament" still works for those games.
 */
function gameGroupKey(game: { tournamentId: string | null; event: string | null }): string | null {
  if (game.tournamentId) return `id:${game.tournamentId}`
  if (game.event && game.event.trim()) return `event:${normalizeName(game.event)}`
  return null
}

export function PlayerExportDialog({
  open,
  onClose,
  player,
  fide,
  clubs,
  tournaments,
  profile,
  combinedElo,
  locale,
  isEs
}: PlayerExportDialogProps) {
  const ids = useId()
  const [scope, setScope] = useState<PgnScope>('all')
  const [tournamentId, setTournamentId] = useState('')
  const [color, setColor] = useState<PgnColor>('all')

  const tournamentOptions = useMemo<TournamentOption[]>(() => {
    const options = new Map<string, TournamentOption>()
    for (const entry of profile.games) {
      const key = gameGroupKey(entry.game)
      if (!key) continue
      const known = entry.game.tournamentId
        ? tournaments.find((t) => `id:${t.id}` === key)
        : undefined
      const current = options.get(key) ?? {
        id: key,
        name: known?.name ?? entry.game.event ?? (isEs ? 'Torneo' : 'Tournament'),
        dateText: known?.dateText ?? entry.game.date ?? null,
        count: 0
      }
      current.count += 1
      options.set(key, current)
    }
    return [...options.values()]
  }, [profile.games, tournaments, isEs])

  useEffect(() => {
    if (!open) return
    setScope('all')
    setColor('all')
    setTournamentId((current) =>
      current && tournamentOptions.some((option) => option.id === current)
        ? current
        : (tournamentOptions[0]?.id ?? '')
    )
  }, [open, tournamentOptions])

  const scopedGames = useMemo(() => {
    if (scope === 'all') return profile.games
    if (!tournamentId) return []
    return profile.games.filter((entry) => gameGroupKey(entry.game) === tournamentId)
  }, [profile.games, scope, tournamentId])

  const selectedGames = useMemo(() => {
    if (color === 'all') return scopedGames
    return scopedGames.filter((entry) => entry.side === color)
  }, [scopedGames, color])

  const selectedTournament = tournamentOptions.find((option) => option.id === tournamentId)
  const scopeLabel =
    scope === 'tournament' && selectedTournament ? selectedTournament.name : undefined

  const handleProfile = () => {
    downloadPlayerProfileHtml({
      player,
      fide,
      clubs,
      tournaments,
      profile,
      combinedElo,
      locale,
      isEs
    })
    onClose()
  }

  const handlePgns = () => {
    downloadPlayerPgns(
      selectedGames.map((entry) => entry.game),
      player.name,
      scopeLabel
    )
    onClose()
  }

  return (
    <Modal
      open={open}
      title={isEs ? 'Descargar' : 'Download'}
      onClose={onClose}
      closeLabel={isEs ? 'Cerrar' : 'Close'}
      footer={
        <button type="button" className="button button--outline" onClick={onClose}>
          {isEs ? 'Cerrar' : 'Close'}
        </button>
      }
    >
      <div className="export-dialog">
        <section className="export-card">
          <div className="export-card__head">
            <FileDown size={18} />
            <div>
              <h3>{isEs ? 'Perfil del jugador (HTML)' : 'Player profile (HTML)'}</h3>
              <p>
                {isEs
                  ? 'Un archivo autocontenido con Elo FIDE, fuerza estimada, torneos, clubes, repertorio y partidas recientes.'
                  : 'A self-contained file with FIDE ratings, estimated strength, tournaments, clubs, repertoire and recent games.'}
              </p>
            </div>
          </div>
          <button type="button" className="button button--primary" onClick={handleProfile}>
            <FileDown size={15} />
            {isEs ? 'Descargar perfil HTML' : 'Download HTML profile'}
          </button>
        </section>

        <section className="export-card">
          <div className="export-card__head">
            <Download size={18} />
            <div>
              <h3>{isEs ? 'Partidas PGN' : 'PGN games'}</h3>
              <p>
                {isEs
                  ? 'Descarga todas las partidas del jugador o filtra por torneo y color.'
                  : 'Download every game for this player or filter by tournament and color.'}
              </p>
            </div>
          </div>

          <div className="export-fields">
            <label className="export-field" htmlFor={`${ids}-scope`}>
              <span>{isEs ? 'Alcance' : 'Scope'}</span>
              <select
                id={`${ids}-scope`}
                value={scope}
                onChange={(event) => setScope(event.target.value as PgnScope)}
                disabled={tournamentOptions.length === 0}
              >
                <option value="all">{isEs ? 'Todas las partidas' : 'All games'}</option>
                <option value="tournament" disabled={tournamentOptions.length === 0}>
                  {isEs ? 'Solo un torneo' : 'One tournament'}
                </option>
              </select>
            </label>

            {scope === 'tournament' ? (
              <label className="export-field" htmlFor={`${ids}-tournament`}>
                <span>{isEs ? 'Torneo' : 'Tournament'}</span>
                <select
                  id={`${ids}-tournament`}
                  value={tournamentId}
                  onChange={(event) => setTournamentId(event.target.value)}
                >
                  {tournamentOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name} ({option.count})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <label className="export-field" htmlFor={`${ids}-color`}>
              <span>{isEs ? 'Color' : 'Color'}</span>
              <select
                id={`${ids}-color`}
                value={color}
                onChange={(event) => setColor(event.target.value as PgnColor)}
              >
                <option value="all">{isEs ? 'Todos' : 'All'}</option>
                <option value="w">{isEs ? 'Con Blancas' : 'As White'}</option>
                <option value="b">{isEs ? 'Con Negras' : 'As Black'}</option>
              </select>
            </label>
          </div>

          <div className="export-summary">
            <strong>
              {selectedGames.length}{' '}
              {selectedGames.length === 1
                ? isEs
                  ? 'partida'
                  : 'game'
                : isEs
                  ? 'partidas'
                  : 'games'}
            </strong>
            {scope === 'tournament' && selectedTournament ? <span> · {selectedTournament.name}</span> : null}
            {color !== 'all' ? (
              <span> · {color === 'w' ? (isEs ? 'Blancas' : 'White') : isEs ? 'Negras' : 'Black'}</span>
            ) : null}
          </div>

          <button
            type="button"
            className="button button--primary"
            onClick={handlePgns}
            disabled={selectedGames.length === 0}
          >
            <Download size={15} />
            {isEs ? `Descargar ${selectedGames.length} PGN${selectedGames.length === 1 ? '' : 's'}` : `Download ${selectedGames.length} PGN${selectedGames.length === 1 ? '' : 's'}`}
          </button>
        </section>
      </div>
    </Modal>
  )
}
