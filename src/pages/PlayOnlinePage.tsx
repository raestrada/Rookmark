import { useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { ChevronDown, Eye, Plus, ShieldCheck, Swords, UserPlus, Users, Zap } from 'lucide-react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useDatabase } from '../contexts/DatabaseContext'
import { useLocale } from '../contexts/LocaleContext'
import { useToast } from '../contexts/ToastContext'
import { PlayerPicker } from '../components/PlayerPicker'
import { LiveGameRoom } from '../components/live/LiveGameRoom'
import { OnlineHistoryPanel } from '../components/live/OnlineHistoryPanel'
import {
  DEFAULT_LIVE_START_FEN,
  extractRoomCode,
  LIVE_TIME_PRESETS,
  type LivePreset,
  type LiveRoomPublicInfo
} from '../lib/liveProtocol'
import { createLiveRoom, fetchLiveRoomInfo, getSavedDisplayName, saveDisplayName } from '../lib/liveClient'
import { cx } from '../lib/utils'

const CATEGORY_SHORT_ES: Record<LivePreset['category'], string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rápida',
  classical: 'Clásica',
  coach: 'Profesor'
}

const CATEGORY_SHORT_EN: Record<LivePreset['category'], string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  coach: 'Coach'
}

export function PlayOnlinePage() {
  const { roomCode: routeRoomCode } = useParams<{ roomCode?: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const activeTab: 'play' | 'archive' = searchParams.get('tab') === 'archive' ? 'archive' : 'play'
  const setActiveTab = (tab: 'play' | 'archive') => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'archive') next.set('tab', 'archive')
    else next.delete('tab')
    setSearchParams(next, { replace: true })
  }
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const isEs = locale.startsWith('es')

  const followed = useMemo(() => db.listFollowing(), [db, revision])
  const savedCount = useMemo(() => db.listOnlineSessions({ limit: 500 }).length, [db, revision])

  const [displayName, setDisplayName] = useState(() => getSavedDisplayName())
  const [myPlayerId, setMyPlayerId] = useState('')
  const [rivalPlayerId, setRivalPlayerId] = useState('')
  const [coachOpen, setCoachOpen] = useState(false)
  const [newStudentName, setNewStudentName] = useState('')
  const [selectedPreset, setSelectedPreset] = useState<string>('5+3')
  const [side, setSide] = useState<'random' | 'w' | 'b'>('random')
  const [allowTakebacks, setAllowTakebacks] = useState(true)
  const [allowSpectators, setAllowSpectators] = useState(true)
  const [customFen, setCustomFen] = useState('')
  const [creating, setCreating] = useState(false)
  const [joinInput, setJoinInput] = useState('')
  const [joinPreview, setJoinPreview] = useState<LiveRoomPublicInfo | null>(null)
  const [joinChecking, setJoinChecking] = useState(false)
  const [joinAsSpectator, setJoinAsSpectator] = useState(false)

  useEffect(() => {
    if (displayName.trim()) saveDisplayName(displayName)
  }, [displayName])

  const handleSelectMyPlayer = (id: string) => {
    setMyPlayerId(id)
    if (id && !displayName.trim()) {
      const rec = db.getPlayerRecord(id)
      if (rec) setDisplayName(rec.name)
    }
  }

  const handleCreateStudent = async () => {
    const clean = newStudentName.trim()
    if (!clean) return
    const created = await db.ensureLocalPlayer({ name: clean, follow: true })
    setRivalPlayerId(created.id)
    setNewStudentName('')
    refresh()
    showToast(
      isEs ? `Alumno "${created.name}" creado en SQLite y seguido.` : `Student "${created.name}" created locally.`,
      'success'
    )
  }

  const handleCheckRoom = async () => {
    const code = extractRoomCode(joinInput)
    if (!code) {
      showToast(isEs ? 'Código o enlace de sala inválido.' : 'Invalid room code or invite link.', 'error')
      return
    }
    setJoinChecking(true)
    try {
      const info = await fetchLiveRoomInfo(code)
      setJoinPreview(info)
      if (!info.exists) {
        showToast(isEs ? 'No existe una sala activa con ese código.' : 'No active room found for that code.', 'error')
      }
    } catch {
      showToast(isEs ? 'No se pudo consultar la sala.' : 'Could not reach room server.', 'error')
    } finally {
      setJoinChecking(false)
    }
  }

  const handleCreateRoom = async () => {
    const cleanName = displayName.trim() || (isEs ? 'Jugador' : 'Player')
    const trimmedFen = customFen.trim()
    if (trimmedFen && trimmedFen !== DEFAULT_LIVE_START_FEN) {
      try {
        new Chess(trimmedFen)
      } catch {
        showToast(isEs ? 'El FEN inicial no es válido.' : 'Custom starting FEN is invalid.', 'error')
        return
      }
    }
    const preset = LIVE_TIME_PRESETS.find((p) => p.id === selectedPreset) ?? LIVE_TIME_PRESETS[5]
    setCreating(true)
    try {
      saveDisplayName(cleanName)
      const created = await createLiveRoom({
        creatorName: cleanName,
        creatorSide: side,
        initialMinutes: preset.initialMinutes,
        incrementSeconds: preset.incrementSeconds,
        unlimited: preset.unlimited,
        initialFen: trimmedFen || undefined,
        allowTakebacks,
        allowSpectators
      })
      navigate(`/play/${created.roomCode}`)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : isEs ? 'No se pudo crear la sala.' : 'Could not create room.',
        'error'
      )
    } finally {
      setCreating(false)
    }
  }

  const handleJoinRoom = (code: string, spectate = false) => {
    const cleanName = displayName.trim() || (isEs ? 'Invitado' : 'Guest')
    saveDisplayName(cleanName)
    setJoinAsSpectator(spectate)
    navigate(`/play/${code.toUpperCase()}`)
  }

  if (routeRoomCode) {
    const code = extractRoomCode(routeRoomCode) ?? routeRoomCode.toUpperCase()
    return (
      <div className="page page--live-room">
        <LiveGameRoom
          roomCode={code}
          displayName={displayName.trim() || (isEs ? 'Jugador' : 'Player')}
          spectate={joinAsSpectator}
          initialMyPlayerId={myPlayerId}
          initialRivalPlayerId={rivalPlayerId}
          onLeave={() => {
            setJoinAsSpectator(false)
            navigate('/play')
          }}
        />
      </div>
    )
  }

  const categoryMap = isEs ? CATEGORY_SHORT_ES : CATEGORY_SHORT_EN

  return (
    <div className="page page--play">
      <header className="page-header live-page-header">
        <div>
          <span className="eyebrow">
            <span className="privacy-dot" aria-hidden="true" />
            {isEs ? 'Pivot efímero seguro · SQLite local' : 'Ephemeral secure pivot · Local SQLite'}
          </span>
          <h1>{isEs ? 'Jugar en línea' : 'Play online'}</h1>
          <p>
            {isEs
              ? 'Partidas en vivo con reloj, chat y revisión colaborativa con Stockfish + Maia-3. Todo queda guardado en tu SQLite local.'
              : 'Live games with clocks, chat, and collaborative Stockfish + Maia-3 review. Everything stays saved in your local SQLite.'}
          </p>
        </div>
      </header>

      <div
        className="dash-tabs live-play-tabs"
        role="tablist"
        aria-label={isEs ? 'Secciones de juego en línea' : 'Play online sections'}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'play'}
          className={cx('dash-tab', activeTab === 'play' && 'is-active')}
          onClick={() => setActiveTab('play')}
        >
          <Swords size={15} />
          <span>{isEs ? 'Jugar en sala' : 'Play in room'}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'archive'}
          className={cx('dash-tab', activeTab === 'archive' && 'is-active')}
          onClick={() => setActiveTab('archive')}
        >
          <Users size={15} />
          <span>{isEs ? 'Partidas guardadas' : 'Saved games'}</span>
          {savedCount > 0 ? <span className="live-tab-count">{savedCount}</span> : null}
        </button>
      </div>

      {activeTab === 'play' ? (
        <div className="live-lobby-grid">
          <section className="live-surface live-lobby-card">
            <div className="live-lobby-card__head">
              <span className="live-lobby-icon">
                <Swords size={18} />
              </span>
              <div>
                <h2>{isEs ? 'Crear nueva sala' : 'Create new room'}</h2>
                <p className="muted">
                  {isEs ? 'Elige ritmo, color y comparte el enlace.' : 'Pick time control, side, and share the link.'}
                </p>
              </div>
            </div>

            <div
              className="live-preset-grid"
              role="radiogroup"
              aria-label={isEs ? 'Control de tiempo' : 'Time control'}
            >
              {LIVE_TIME_PRESETS.map((preset) => {
                const active = selectedPreset === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={cx('live-preset-tile', active && 'is-active', preset.unlimited && 'is-coach')}
                    onClick={() => setSelectedPreset(preset.id)}
                  >
                    <strong>{preset.label}</strong>
                    <span>{categoryMap[preset.category]}</span>
                  </button>
                )
              })}
            </div>

            <div className="live-control-row">
              <span className="live-field-label">{isEs ? 'Color' : 'Side'}</span>
              <div className="live-segmented" role="radiogroup" aria-label={isEs ? 'Color' : 'Side'}>
                {(
                  [
                    { id: 'w', labelEs: '♔ Blancas', labelEn: '♔ White' },
                    { id: 'random', labelEs: 'Aleatorio', labelEn: 'Random' },
                    { id: 'b', labelEs: '♚ Negras', labelEn: '♚ Black' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={side === opt.id}
                    className={cx('live-segmented__btn', side === opt.id && 'is-active')}
                    onClick={() => setSide(opt.id)}
                  >
                    {isEs ? opt.labelEs : opt.labelEn}
                  </button>
                ))}
              </div>
            </div>

            <div className="live-toggle-row">
              <label className={cx('live-toggle-chip', allowTakebacks && 'is-active')}>
                <input type="checkbox" checked={allowTakebacks} onChange={(e) => setAllowTakebacks(e.target.checked)} />
                <span>{isEs ? 'Permitir deshacer jugada' : 'Allow takebacks'}</span>
              </label>
              <label className={cx('live-toggle-chip', allowSpectators && 'is-active')}>
                <input
                  type="checkbox"
                  checked={allowSpectators}
                  onChange={(e) => setAllowSpectators(e.target.checked)}
                />
                <span>{isEs ? 'Permitir espectadores' : 'Allow spectators'}</span>
              </label>
            </div>

            <details className="live-fen-details">
              <summary>{isEs ? 'Posición inicial personalizada (FEN)' : 'Custom starting position (FEN)'}</summary>
              <input
                type="text"
                value={customFen}
                onChange={(e) => setCustomFen(e.target.value)}
                placeholder={DEFAULT_LIVE_START_FEN}
              />
            </details>

            <button
              type="button"
              className="button button--primary button--lg live-create-btn"
              disabled={creating}
              onClick={() => void handleCreateRoom()}
            >
              <Plus size={18} />
              {creating
                ? isEs
                  ? 'Creando sala…'
                  : 'Creating room…'
                : isEs
                  ? 'Crear sala e invitar'
                  : 'Create room & invite'}
            </button>
          </section>

          <div className="live-lobby-right">
            <section className="live-surface live-lobby-card">
              <div className="live-lobby-card__head">
                <span className="live-lobby-icon live-lobby-icon--join">
                  <Zap size={18} />
                </span>
                <div>
                  <h2>{isEs ? 'Unirse a una sala' : 'Join a room'}</h2>
                  <p className="muted">
                    {isEs
                      ? 'Pega el código de 8 letras o el enlace recibido.'
                      : 'Paste the 8-character code or invite link.'}
                  </p>
                </div>
              </div>

              <form
                className="live-join-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  const code = extractRoomCode(joinInput)
                  if (code) handleJoinRoom(code, false)
                  else void handleCheckRoom()
                }}
              >
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => {
                    setJoinInput(e.target.value)
                    setJoinPreview(null)
                  }}
                  placeholder={isEs ? 'Ej. K7MP4Q9R o enlace…' : 'e.g. K7MP4Q9R or link…'}
                />
                <div className="live-join-actions">
                  <button type="submit" className="button button--primary" disabled={!extractRoomCode(joinInput)}>
                    <Swords size={15} />
                    {isEs ? 'Entrar a jugar' : 'Join game'}
                  </button>
                  <button
                    type="button"
                    className="button button--outline"
                    disabled={joinChecking || !joinInput.trim()}
                    onClick={() => void handleCheckRoom()}
                  >
                    {joinChecking ? (isEs ? 'Buscando…' : 'Checking…') : isEs ? 'Ver sala' : 'Preview'}
                  </button>
                </div>
              </form>

              {joinPreview?.exists ? (
                <div className="live-join-preview">
                  <strong>
                    {joinPreview.whiteName ?? (isEs ? 'Libre' : 'Open')} vs{' '}
                    {joinPreview.blackName ?? (isEs ? 'Libre' : 'Open')}
                  </strong>
                  <div className="live-history-card__meta">
                    <span className="live-pill">
                      {joinPreview.timeControl?.unlimited ? '∞' : joinPreview.timeControl?.label}
                    </span>
                    <span className="live-pill">{joinPreview.status}</span>
                    {joinPreview.openSeat ? (
                      <span className="muted">
                        {isEs
                          ? `Asiento libre: ${joinPreview.openSeat === 'w' ? 'Blancas' : 'Negras'}`
                          : `Open seat: ${joinPreview.openSeat === 'w' ? 'White' : 'Black'}`}
                      </span>
                    ) : null}
                  </div>
                  <div className="row-actions">
                    {joinPreview.openSeat ? (
                      <button
                        type="button"
                        className="button button--primary button--sm"
                        onClick={() => handleJoinRoom(joinPreview.roomCode, false)}
                      >
                        {isEs ? 'Jugar ahora' : 'Play now'}
                      </button>
                    ) : null}
                    {joinPreview.allowSpectators ? (
                      <button
                        type="button"
                        className="button button--outline button--sm"
                        onClick={() => handleJoinRoom(joinPreview.roomCode, true)}
                      >
                        <Eye size={14} />
                        {isEs ? 'Ver como espectador' : 'Watch'}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>

            <section className="live-surface live-lobby-card">
              <div className="live-identity-field">
                <label className="live-field-label" htmlFor="live-display-name">
                  {isEs ? 'Tu nombre en la partida' : 'Your display name'}
                </label>
                <input
                  id="live-display-name"
                  type="text"
                  maxLength={48}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={isEs ? 'Ej. Profe Rodrigo' : 'e.g. Coach Alex'}
                />
              </div>

              <button
                type="button"
                className="live-coach-accordion-btn"
                onClick={() => setCoachOpen((v) => !v)}
                aria-expanded={coachOpen}
              >
                <span>
                  <Users size={15} />
                  {isEs
                    ? 'Modo profesor: vincular perfil / alumno (SQLite)'
                    : 'Coach mode: link profile / student (SQLite)'}
                </span>
                <ChevronDown size={16} className={cx('live-chevron', coachOpen && 'is-open')} />
              </button>

              {coachOpen ? (
                <div className="live-coach-panel">
                  <div className="live-coach-grid">
                    <PlayerPicker
                      value={myPlayerId}
                      onChange={handleSelectMyPlayer}
                      followed={followed}
                      label={isEs ? 'Tu perfil en SQLite' : 'Your SQLite profile'}
                      placeholder={isEs ? 'Elegir perfil…' : 'Select profile…'}
                      size="sm"
                    />
                    <PlayerPicker
                      value={rivalPlayerId}
                      onChange={setRivalPlayerId}
                      followed={followed}
                      label={isEs ? 'Alumno / rival' : 'Student / rival'}
                      placeholder={isEs ? 'Elegir alumno…' : 'Select student…'}
                      size="sm"
                    />
                  </div>
                  <div className="live-quick-student">
                    <input
                      type="text"
                      value={newStudentName}
                      onChange={(e) => setNewStudentName(e.target.value)}
                      placeholder={isEs ? 'Crear alumno nuevo en SQLite…' : 'Create new local student…'}
                    />
                    <button
                      type="button"
                      className="button button--outline button--sm"
                      disabled={!newStudentName.trim()}
                      onClick={() => void handleCreateStudent()}
                    >
                      <UserPlus size={14} />
                      {isEs ? 'Crear' : 'Create'}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="live-privacy-note">
                <ShieldCheck size={15} />
                <span>
                  {isEs
                    ? 'El worker de Cloudflare solo hace de pivote efímero (se auto-borra en 3 h). Partidas, chats y notas viven en tu navegador.'
                    : 'The Cloudflare Worker is only an ephemeral relay (auto-wiped in 3 h). Games, chats, and notes live in your browser.'}
                </span>
              </div>
            </section>
          </div>
        </div>
      ) : (
        <div id="live-archive">
          <OnlineHistoryPanel followed={followed} />
        </div>
      )}
    </div>
  )
}
