import { useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { Eye, Plus, ShieldCheck, Swords, UserPlus, Zap } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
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

const PRESET_CATEGORIES: Array<{ id: LivePreset['category']; es: string; en: string }> = [
  { id: 'bullet', es: 'Bullet', en: 'Bullet' },
  { id: 'blitz', es: 'Blitz', en: 'Blitz' },
  { id: 'rapid', es: 'Rápida', en: 'Rapid' },
  { id: 'classical', es: 'Clásica', en: 'Classical' },
  { id: 'coach', es: 'Profesor', en: 'Coach' }
]

export function PlayOnlinePage() {
  const { roomCode: routeRoomCode } = useParams<{ roomCode?: string }>()
  const navigate = useNavigate()
  const { db, revision, refresh } = useDatabase()
  const { locale } = useLocale()
  const { showToast } = useToast()
  const isEs = locale.startsWith('es')

  const followed = useMemo(() => db.listFollowing(), [db, revision])

  const [displayName, setDisplayName] = useState(() => getSavedDisplayName())
  const [myPlayerId, setMyPlayerId] = useState('')
  const [rivalPlayerId, setRivalPlayerId] = useState('')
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

  // Auto-fill displayName when selecting a local player profile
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

  return (
    <div className="page page--play">
      <header className="page-head">
        <div>
          <span className="kicker">
            <ShieldCheck size={13} />
            {isEs ? 'Pivot efímero seguro · SQLite local' : 'Ephemeral secure pivot · Local SQLite'}
          </span>
          <h1>{isEs ? 'Jugar en línea' : 'Play online'}</h1>
          <p className="muted">
            {isEs
              ? 'Partidas en vivo con reloj, chat, drag & drop, premoves y revisión colaborativa con Stockfish + Maia-3. Todo queda guardado en el SQLite de cada jugador.'
              : 'Live games with clocks, chat, drag & drop, premoves, and collaborative Stockfish + Maia-3 review. Everything is saved in each player’s local SQLite.'}
          </p>
        </div>
      </header>

      <section className="card live-identity-card">
        <div className="live-identity-card__field">
          <label htmlFor="live-display-name">{isEs ? 'Tu nombre en la partida' : 'Your display name'}</label>
          <input
            id="live-display-name"
            type="text"
            maxLength={48}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={isEs ? 'Ej. Profe Rodrigo' : 'e.g. Coach Alex'}
          />
        </div>
        <div className="live-identity-card__field">
          <PlayerPicker
            value={myPlayerId}
            onChange={handleSelectMyPlayer}
            followed={followed}
            label={isEs ? 'Tu perfil en SQLite (opcional)' : 'Your SQLite profile (optional)'}
            placeholder={isEs ? 'Vincular para tus estadísticas…' : 'Link for your stats…'}
            size="sm"
          />
        </div>
        <div className="live-identity-card__field">
          <PlayerPicker
            value={rivalPlayerId}
            onChange={setRivalPlayerId}
            followed={followed}
            label={isEs ? 'Alumno / rival (para organizar)' : 'Student / rival (to organize)'}
            placeholder={isEs ? 'Elegir alumno…' : 'Pick student…'}
            size="sm"
          />
          <div className="live-quick-student">
            <input
              type="text"
              value={newStudentName}
              onChange={(e) => setNewStudentName(e.target.value)}
              placeholder={isEs ? '+ Crear alumno nuevo…' : '+ Create new student…'}
            />
            <button
              type="button"
              className="button button--outline button--xs"
              disabled={!newStudentName.trim()}
              onClick={() => void handleCreateStudent()}
            >
              <UserPlus size={13} />
            </button>
          </div>
        </div>
      </section>

      <div className="live-lobby-grid">
        <section className="card live-lobby-card">
          <div className="live-lobby-card__head">
            <Swords size={18} />
            <h2>{isEs ? 'Crear nueva sala' : 'Create new room'}</h2>
          </div>

          <div className="live-presets">
            {PRESET_CATEGORIES.map((cat) => (
              <div key={cat.id} className="live-preset-row">
                <span className="live-preset-row__label">{isEs ? cat.es : cat.en}</span>
                <div className="live-preset-row__btns">
                  {LIVE_TIME_PRESETS.filter((p) => p.category === cat.id).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={cx('live-preset-btn', selectedPreset === preset.id && 'is-active')}
                      onClick={() => setSelectedPreset(preset.id)}
                    >
                      {preset.label === '∞' ? (isEs ? '∞ Sin reloj' : '∞ Unlimited') : preset.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="live-side-picker">
            <span>{isEs ? 'Color' : 'Side'}</span>
            <div className="row-actions">
              {(
                [
                  { id: 'random', labelEs: 'Aleatorio', labelEn: 'Random' },
                  { id: 'w', labelEs: '♔ Blancas', labelEn: '♔ White' },
                  { id: 'b', labelEs: '♚ Negras', labelEn: '♚ Black' }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={cx('button button--sm', side === opt.id ? 'button--primary' : 'button--outline')}
                  onClick={() => setSide(opt.id)}
                >
                  {isEs ? opt.labelEs : opt.labelEn}
                </button>
              ))}
            </div>
          </div>

          <div className="live-toggles">
            <label className="live-check">
              <input type="checkbox" checked={allowTakebacks} onChange={(e) => setAllowTakebacks(e.target.checked)} />
              <span>
                {isEs ? 'Permitir deshacer jugada (ideal para clases)' : 'Allow takebacks (great for coaching)'}
              </span>
            </label>
            <label className="live-check">
              <input type="checkbox" checked={allowSpectators} onChange={(e) => setAllowSpectators(e.target.checked)} />
              <span>{isEs ? 'Permitir espectadores' : 'Allow spectators'}</span>
            </label>
          </div>

          <details className="live-fen-details">
            <summary>
              {isEs
                ? 'Posición inicial personalizada (FEN) — ejercicios de clase'
                : 'Custom starting position (FEN) — coaching drills'}
            </summary>
            <input
              type="text"
              value={customFen}
              onChange={(e) => setCustomFen(e.target.value)}
              placeholder={DEFAULT_LIVE_START_FEN}
            />
          </details>

          <button
            type="button"
            className="button button--primary live-create-btn"
            disabled={creating}
            onClick={() => void handleCreateRoom()}
          >
            <Plus size={17} />
            {creating
              ? isEs
                ? 'Creando sala…'
                : 'Creating room…'
              : isEs
                ? 'Crear sala e invitar'
                : 'Create room & invite'}
          </button>
        </section>

        <section className="card live-lobby-card">
          <div className="live-lobby-card__head">
            <Zap size={18} />
            <h2>{isEs ? 'Unirse a una sala' : 'Join a room'}</h2>
          </div>
          <p className="muted">
            {isEs
              ? 'Pega el código de 8 letras o el enlace que te compartió tu rival o profesor.'
              : 'Paste the 8-character code or invite link shared by your opponent or coach.'}
          </p>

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
            <div className="row-actions">
              <button
                type="button"
                className="button button--outline"
                disabled={joinChecking || !joinInput.trim()}
                onClick={() => void handleCheckRoom()}
              >
                {joinChecking ? (isEs ? 'Buscando…' : 'Checking…') : isEs ? 'Ver sala' : 'Preview'}
              </button>
              <button type="submit" className="button button--primary" disabled={!extractRoomCode(joinInput)}>
                <Swords size={15} />
                {isEs ? 'Entrar a jugar' : 'Join game'}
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
                <span className="pill">
                  {joinPreview.timeControl?.unlimited ? '∞' : joinPreview.timeControl?.label}
                </span>
                <span className="pill">{joinPreview.status}</span>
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
                    {isEs ? 'Entrar como espectador' : 'Watch as spectator'}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="live-privacy-note">
            <ShieldCheck size={16} />
            <p className="muted">
              {isEs
                ? 'Privacidad total: el worker de Cloudflare solo hace de pivote temporal (auto-borrado en 3 h). Las partidas, chats, notas de profesor y análisis viven exclusivamente en tu navegador.'
                : 'Privacy first: the Cloudflare worker only acts as an ephemeral relay (auto-wiped after 3 h). Games, chats, coach notes, and analyses stay exclusively in your browser.'}
            </p>
          </div>
        </section>
      </div>

      <OnlineHistoryPanel followed={followed} />
    </div>
  )
}
