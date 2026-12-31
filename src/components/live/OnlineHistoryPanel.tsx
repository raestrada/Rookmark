import { useMemo, useState } from 'react'
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Download,
  MessageSquareText,
  Save,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  Users
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useDatabase } from '../../contexts/DatabaseContext'
import { useLocale } from '../../contexts/LocaleContext'
import { useToast } from '../../contexts/ToastContext'
import { useConfirm } from '../../contexts/ConfirmContext'
import { PlayerPicker } from '../PlayerPicker'
import { Modal } from '../Modal'
import { terminationLabel } from '../../lib/liveProtocol'
import { cx, formatDate, normalizeName } from '../../lib/utils'
import type { FollowedPlayer, OnlineSessionWithMeta } from '../../types'

interface PlayerGroup {
  key: string
  playerId: string | null
  name: string
  sessions: OnlineSessionWithMeta[]
  wins: number
  draws: number
  losses: number
  avgAccuracy: number | null
  lastPlayedAt: string
}

interface OnlineHistoryPanelProps {
  followed: FollowedPlayer[]
}

export function OnlineHistoryPanel({ followed }: OnlineHistoryPanelProps) {
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const isEs = locale.startsWith('es')

  const [viewMode, setViewMode] = useState<'list' | 'players'>('list')
  const [filterPlayerId, setFilterPlayerId] = useState('')
  const [query, setQuery] = useState('')
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set())
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null)
  const [notesDraft, setNotesDraft] = useState('')
  const [linkingSession, setLinkingSession] = useState<OnlineSessionWithMeta | null>(null)
  const [linkWhiteId, setLinkWhiteId] = useState('')
  const [linkBlackId, setLinkBlackId] = useState('')
  const [newStudentName, setNewStudentName] = useState('')
  const [chatSession, setChatSession] = useState<OnlineSessionWithMeta | null>(null)

  const sessions = useMemo(
    () => db.listOnlineSessions({ playerId: filterPlayerId || undefined, query }),
    [db, revision, filterPlayerId, query]
  )

  const playerGroups = useMemo<PlayerGroup[]>(() => {
    const map = new Map<string, PlayerGroup>()
    const pushSession = (
      key: string,
      playerId: string | null,
      name: string,
      side: 'w' | 'b',
      s: OnlineSessionWithMeta
    ) => {
      let group = map.get(key)
      if (!group) {
        group = {
          key,
          playerId,
          name,
          sessions: [],
          wins: 0,
          draws: 0,
          losses: 0,
          avgAccuracy: null,
          lastPlayedAt: s.playedAt
        }
        map.set(key, group)
      }
      if (!group.sessions.some((x) => x.id === s.id)) {
        group.sessions.push(s)
        if (s.result === '1-0') {
          if (side === 'w') group.wins += 1
          else group.losses += 1
        } else if (s.result === '0-1') {
          if (side === 'b') group.wins += 1
          else group.losses += 1
        } else if (s.result === '1/2-1/2') {
          group.draws += 1
        }
        if (s.playedAt > group.lastPlayedAt) group.lastPlayedAt = s.playedAt
      }
    }

    for (const s of sessions) {
      const wName = s.whitePlayer?.name ?? s.whiteName
      const bName = s.blackPlayer?.name ?? s.blackName
      const wKey = s.whitePlayerId ? `id:${s.whitePlayerId}` : `name:${normalizeName(wName)}`
      const bKey = s.blackPlayerId ? `id:${s.blackPlayerId}` : `name:${normalizeName(bName)}`
      pushSession(wKey, s.whitePlayerId, wName, 'w', s)
      pushSession(bKey, s.blackPlayerId, bName, 'b', s)
    }

    return [...map.values()]
      .map((g) => {
        const accs: number[] = []
        for (const s of g.sessions) {
          if (!s.analysis) continue
          const isW = g.playerId ? s.whitePlayerId === g.playerId : normalizeName(s.whiteName) === normalizeName(g.name)
          const isB = g.playerId ? s.blackPlayerId === g.playerId : normalizeName(s.blackName) === normalizeName(g.name)
          if (isW) accs.push(s.analysis.whiteAccuracy)
          else if (isB) accs.push(s.analysis.blackAccuracy)
        }
        return {
          ...g,
          avgAccuracy: accs.length ? Math.round((accs.reduce((a, b) => a + b, 0) / accs.length) * 10) / 10 : null
        }
      })
      .sort((a, b) => {
        if (a.sessions.length !== b.sessions.length) return b.sessions.length - a.sessions.length
        return b.lastPlayedAt.localeCompare(a.lastPlayedAt)
      })
  }, [sessions])

  const openNotesEditor = (s: OnlineSessionWithMeta) => {
    setEditingNotesId(s.id)
    setNotesDraft(s.notes)
  }

  const saveNotes = async (sessionId: string) => {
    await db.updateOnlineSessionNotes(sessionId, notesDraft.trim())
    setEditingNotesId(null)
    refresh()
    showToast(isEs ? 'Notas guardadas en SQLite.' : 'Notes saved to SQLite.', 'success')
  }

  const openLinkModal = (s: OnlineSessionWithMeta) => {
    setLinkingSession(s)
    setLinkWhiteId(s.whitePlayerId ?? '')
    setLinkBlackId(s.blackPlayerId ?? '')
    setNewStudentName('')
  }

  const savePlayerLinks = async () => {
    if (!linkingSession) return
    await db.updateOnlineSessionPlayers(linkingSession.id, {
      whitePlayerId: linkWhiteId || null,
      blackPlayerId: linkBlackId || null
    })
    setLinkingSession(null)
    refresh()
    showToast(isEs ? 'Jugadores vinculados y guardados en SQLite.' : 'Players linked and saved to SQLite.', 'success')
  }

  const quickCreateStudent = async (assignTo: 'w' | 'b') => {
    const clean = newStudentName.trim()
    if (!clean) return
    const created = await db.ensureLocalPlayer({ name: clean, follow: true })
    if (assignTo === 'w') setLinkWhiteId(created.id)
    else setLinkBlackId(created.id)
    setNewStudentName('')
    refresh()
    showToast(
      isEs ? `Alumno "${created.name}" creado en SQLite y seguido.` : `Student "${created.name}" created and followed.`,
      'success'
    )
  }

  const copyPgn = async (pgn: string) => {
    try {
      await navigator.clipboard.writeText(pgn)
      showToast(isEs ? 'PGN copiado.' : 'PGN copied.', 'success')
    } catch {
      showToast(isEs ? 'No se pudo copiar.' : 'Could not copy.', 'error')
    }
  }

  const downloadPgn = (s: OnlineSessionWithMeta) => {
    const blob = new Blob([s.pgn], { type: 'application/x-chess-pgn' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${s.whiteName} vs ${s.blackName} - ${s.roomCode}.pgn`.replace(/[\\/:*?"<>|]+/g, '-')
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleDelete = async (s: OnlineSessionWithMeta) => {
    const ok = await confirm({
      title: isEs ? 'Eliminar partida en línea' : 'Delete online game',
      message: isEs
        ? `¿Eliminar "${s.whiteName} vs ${s.blackName}" de tu SQLite local (incluyendo chat y notas)?`
        : `Delete "${s.whiteName} vs ${s.blackName}" from your local SQLite (including chat and notes)?`,
      confirmLabel: isEs ? 'Eliminar' : 'Delete',
      cancelLabel: isEs ? 'Cancelar' : 'Cancel',
      destructive: true
    })
    if (!ok) return
    await db.deleteOnlineSession(s.id, true)
    refresh()
    showToast(isEs ? 'Partida eliminada.' : 'Game deleted.', 'success')
  }

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const renderSessionCard = (s: OnlineSessionWithMeta) => {
    const chatCount = s.chat.filter((m) => m.sender !== 'system').length
    const isEditing = editingNotesId === s.id
    return (
      <article key={s.id} className="live-history-card">
        <div className="live-history-card__top">
          <div className="live-history-card__players">
            <span className="live-history-card__match">
              <span className="live-piece-dot live-piece-dot--w" aria-hidden="true" />
              <strong>{s.whitePlayer?.name ?? s.whiteName}</strong>
              {s.whitePlayerId ? <UserCheck size={12} className="live-linked-icon" /> : null}
              <span className="muted">vs</span>
              <span className="live-piece-dot live-piece-dot--b" aria-hidden="true" />
              <strong>{s.blackPlayer?.name ?? s.blackName}</strong>
              {s.blackPlayerId ? <UserCheck size={12} className="live-linked-icon" /> : null}
            </span>
            <div className="live-history-card__meta">
              <span className="live-pill">{s.result}</span>
              <span className="live-pill">{s.unlimited ? '∞' : s.timeControlLabel}</span>
              {s.openingEco ? (
                <span className="muted">
                  {s.openingEco}
                  {s.openingName ? ` · ${s.openingName}` : ''}
                </span>
              ) : null}
              <span className="muted">{formatDate(s.playedAt, locale)}</span>
              {s.termination ? (
                <span className="muted">
                  {terminationLabel(s.termination as Parameters<typeof terminationLabel>[0], isEs)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="live-history-card__badges">
            {s.analysis ? (
              <span className="live-acc-pill" title="Stockfish Accuracy">
                ♔ {s.analysis.whiteAccuracy.toFixed(0)}% · ♚ {s.analysis.blackAccuracy.toFixed(0)}%
              </span>
            ) : (
              <span className="muted">{isEs ? 'Sin analizar' : 'Not analyzed'}</span>
            )}
          </div>
        </div>

        {isEditing ? (
          <div className="live-history-notes-edit">
            <textarea
              rows={2}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder={
                isEs
                  ? 'Notas del profesor: errores tácticos, plan de apertura, tareas…'
                  : 'Coach notes: tactical errors, opening plan, homework…'
              }
            />
            <div className="row-actions">
              <button type="button" className="button button--primary button--xs" onClick={() => void saveNotes(s.id)}>
                <Save size={13} />
                {isEs ? 'Guardar nota' : 'Save note'}
              </button>
              <button type="button" className="button button--ghost button--xs" onClick={() => setEditingNotesId(null)}>
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>
            </div>
          </div>
        ) : s.notes ? (
          <button
            type="button"
            className="live-history-notes-view"
            onClick={() => openNotesEditor(s)}
            title={isEs ? 'Editar nota' : 'Edit note'}
          >
            <strong>{isEs ? 'Nota:' : 'Note:'}</strong> {s.notes}
          </button>
        ) : null}

        <div className="live-history-card__actions">
          <button
            type="button"
            className="button button--primary button--xs"
            onClick={() => navigate(`/analysis?game=${encodeURIComponent(s.gameId)}`)}
          >
            <BarChart3 size={13} />
            {isEs ? 'Abrir en Análisis' : 'Open Analysis'}
          </button>
          <button type="button" className="button button--outline button--xs" onClick={() => openLinkModal(s)}>
            <UserPlus size={13} />
            {isEs ? 'Jugadores' : 'Players'}
          </button>
          <button type="button" className="button button--outline button--xs" onClick={() => openNotesEditor(s)}>
            <Save size={13} />
            {s.notes ? (isEs ? 'Editar nota' : 'Edit note') : isEs ? 'Añadir nota' : 'Add note'}
          </button>
          {s.chat.length > 0 ? (
            <button type="button" className="button button--outline button--xs" onClick={() => setChatSession(s)}>
              <MessageSquareText size={13} />
              {isEs ? `Chat (${chatCount})` : `Chat (${chatCount})`}
            </button>
          ) : null}
          <button
            type="button"
            className="button button--ghost button--xs"
            onClick={() => void copyPgn(s.pgn)}
            title={isEs ? 'Copiar PGN' : 'Copy PGN'}
          >
            <Clipboard size={13} />
          </button>
          <button
            type="button"
            className="button button--ghost button--xs"
            onClick={() => downloadPgn(s)}
            title={isEs ? 'Descargar PGN' : 'Download PGN'}
          >
            <Download size={13} />
          </button>
          <button
            type="button"
            className="button button--ghost button--xs"
            onClick={() => void handleDelete(s)}
            title={isEs ? 'Eliminar' : 'Delete'}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </article>
    )
  }

  return (
    <section className="live-surface live-history">
      <div className="live-history__header">
        <div>
          <h2>{isEs ? 'Archivo de partidas en línea (SQLite local)' : 'Online game archive (local SQLite)'}</h2>
          <p className="muted">
            {isEs
              ? 'Cada partida terminada, su chat y tus notas de profesor quedan guardados en este navegador y organizados por alumno.'
              : 'Every finished game, its chat, and your coach notes stay saved in this browser and organized by student.'}
          </p>
        </div>
        <div className="live-history__view-toggle" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'list'}
            className={cx('button button--sm', viewMode === 'list' ? 'button--primary' : 'button--outline')}
            onClick={() => setViewMode('list')}
          >
            {isEs ? 'Cronológico' : 'Timeline'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'players'}
            className={cx('button button--sm', viewMode === 'players' ? 'button--primary' : 'button--outline')}
            onClick={() => setViewMode('players')}
          >
            <Users size={14} />
            {isEs ? 'Por jugador' : 'By player'}
          </button>
        </div>
      </div>

      <div className="live-history__filters">
        <div className="live-history__search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isEs ? 'Buscar por alumno, apertura, nota o código…' : 'Search by student, opening, note or room code…'
            }
          />
        </div>
        <div className="live-history__picker">
          <PlayerPicker
            value={filterPlayerId}
            onChange={setFilterPlayerId}
            followed={followed}
            placeholder={isEs ? 'Filtrar por jugador…' : 'Filter by player…'}
            size="sm"
          />
          {filterPlayerId ? (
            <button type="button" className="button button--ghost button--xs" onClick={() => setFilterPlayerId('')}>
              {isEs ? 'Limpiar' : 'Clear'}
            </button>
          ) : null}
        </div>
      </div>

      {sessions.length === 0 ? (
        <div className="live-history__empty">
          <p className="muted">
            {isEs
              ? 'Todavía no hay partidas en línea guardadas en este navegador. Crea una sala o únete a una partida para empezar.'
              : 'No online games saved in this browser yet. Create a room or join a match to get started.'}
          </p>
        </div>
      ) : viewMode === 'list' ? (
        <div className="live-history__list">{sessions.map(renderSessionCard)}</div>
      ) : (
        <div className="live-history__groups">
          {playerGroups.map((g) => {
            const expanded = expandedGroups.has(g.key) || playerGroups.length <= 3
            return (
              <div key={g.key} className="live-player-group">
                <button
                  type="button"
                  className="live-player-group__header"
                  onClick={() => toggleGroup(g.key)}
                  aria-expanded={expanded}
                >
                  <span className="live-player-group__title">
                    {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    <strong>{g.name}</strong>
                    {g.playerId ? (
                      <span className="live-player-tag">{isEs ? 'En SQLite' : 'Linked'}</span>
                    ) : (
                      <span className="live-player-tag is-unlinked">{isEs ? 'Sin vincular' : 'Unlinked'}</span>
                    )}
                  </span>
                  <span className="live-player-group__stats">
                    <span>
                      {g.sessions.length}{' '}
                      {isEs
                        ? g.sessions.length === 1
                          ? 'partida'
                          : 'partidas'
                        : g.sessions.length === 1
                          ? 'game'
                          : 'games'}
                    </span>
                    <span className="live-wdl">
                      <em className="is-w">{g.wins}V</em> / <em className="is-d">{g.draws}E</em> /{' '}
                      <em className="is-l">{g.losses}D</em>
                    </span>
                    {g.avgAccuracy !== null ? (
                      <span className="live-acc-pill">Ø {g.avgAccuracy.toFixed(1)}%</span>
                    ) : null}
                    <span className="muted">{formatDate(g.lastPlayedAt, locale)}</span>
                  </span>
                </button>
                {expanded ? <div className="live-player-group__body">{g.sessions.map(renderSessionCard)}</div> : null}
              </div>
            )
          })}
        </div>
      )}

      {linkingSession ? (
        <Modal
          open={Boolean(linkingSession)}
          title={isEs ? 'Organizar jugadores de la partida' : 'Organize game players'}
          closeLabel={isEs ? 'Cerrar' : 'Close'}
          onClose={() => setLinkingSession(null)}
        >
          <div className="live-link-modal">
            <p className="muted">
              {isEs
                ? 'Asigna cada asiento a un perfil del directorio SQLite local para agrupar partidas, estadísticas y notas por alumno.'
                : 'Assign each seat to a player in your local SQLite directory to group games, stats, and notes by student.'}
            </p>
            <div className="live-link-modal__row">
              <label>{isEs ? `Blancas (${linkingSession.whiteName})` : `White (${linkingSession.whiteName})`}</label>
              <PlayerPicker
                value={linkWhiteId}
                onChange={setLinkWhiteId}
                followed={followed}
                placeholder={isEs ? 'Seleccionar jugador…' : 'Select player…'}
              />
            </div>
            <div className="live-link-modal__row">
              <label>{isEs ? `Negras (${linkingSession.blackName})` : `Black (${linkingSession.blackName})`}</label>
              <PlayerPicker
                value={linkBlackId}
                onChange={setLinkBlackId}
                followed={followed}
                placeholder={isEs ? 'Seleccionar jugador…' : 'Select player…'}
              />
            </div>

            <div className="live-link-modal__create">
              <strong>{isEs ? '¿Alumno nuevo? Créalo aquí:' : 'New student? Create locally:'}</strong>
              <div className="live-link-modal__create-row">
                <input
                  type="text"
                  value={newStudentName}
                  onChange={(e) => setNewStudentName(e.target.value)}
                  placeholder={isEs ? 'Nombre del alumno…' : 'Student name…'}
                />
                <button
                  type="button"
                  className="button button--outline button--xs"
                  disabled={!newStudentName.trim()}
                  onClick={() => void quickCreateStudent('w')}
                >
                  + {isEs ? 'Blancas' : 'White'}
                </button>
                <button
                  type="button"
                  className="button button--outline button--xs"
                  disabled={!newStudentName.trim()}
                  onClick={() => void quickCreateStudent('b')}
                >
                  + {isEs ? 'Negras' : 'Black'}
                </button>
              </div>
            </div>

            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="button button--ghost" onClick={() => setLinkingSession(null)}>
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>
              <button type="button" className="button button--primary" onClick={() => void savePlayerLinks()}>
                <UserCheck size={15} />
                {isEs ? 'Guardar vínculo' : 'Save link'}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {chatSession ? (
        <Modal
          open={Boolean(chatSession)}
          title={
            isEs
              ? `Chat · ${chatSession.whiteName} vs ${chatSession.blackName}`
              : `Chat · ${chatSession.whiteName} vs ${chatSession.blackName}`
          }
          closeLabel={isEs ? 'Cerrar' : 'Close'}
          onClose={() => setChatSession(null)}
        >
          <div className="live-saved-chat">
            {chatSession.chat.map((msg) => (
              <div
                key={msg.id}
                className={cx('live-chat__bubble', msg.sender === 'system' ? 'live-chat__system' : 'is-other')}
              >
                {msg.sender !== 'system' ? (
                  <div className="live-chat__meta">
                    <strong>{msg.name}</strong>
                    <span>
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ) : null}
                <p className="live-chat__text">
                  {msg.moveSan ? <span className="live-chat__move-chip">{msg.moveSan}</span> : null}
                  <span>{msg.text}</span>
                </p>
              </div>
            ))}
          </div>
        </Modal>
      ) : null}
    </section>
  )
}
