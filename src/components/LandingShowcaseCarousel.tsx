import { useEffect, useState, type KeyboardEvent } from 'react'
import {
  ArrowRight,
  BarChart3,
  Brain,
  Building2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Dumbbell,
  GitBranch,
  Maximize2,
  MessageSquare,
  Sparkles,
  Swords,
  Target,
  Trophy,
  Upload,
  Users,
  X
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { asset } from '../lib/assets'

interface CarouselSlide {
  id: string
  isHero?: boolean
  image: string
  route: string
  tabLabel: string
  eyebrow: string
  title: string
  description: string
  ctaLabel: string
  highlights: string[]
  icon: typeof Brain
}

interface LandingShowcaseCarouselProps {
  isEs: boolean
  includeHeroSlide?: boolean
  heroEyebrow?: string
  heroTitle?: string
  heroSubtitle?: string
  importLabel?: string
  analyzeLabel?: string
  demoLabel?: string
  seeding?: boolean
  onImport?: () => void
  onLoadDemo?: () => void
}

export function LandingShowcaseCarousel({
  isEs,
  includeHeroSlide = false,
  heroEyebrow,
  heroTitle,
  heroSubtitle,
  importLabel,
  analyzeLabel,
  demoLabel,
  seeding = false,
  onImport,
  onLoadDemo
}: LandingShowcaseCarouselProps) {
  const navigate = useNavigate()
  const [activeIndex, setActiveIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)

  const featureSlides: CarouselSlide[] = [
    {
      id: 'play-online',
      image: asset('art/showcase/play-online.webp'),
      route: '/play',
      tabLabel: isEs ? 'Jugar en línea' : 'Play Online',
      eyebrow: isEs ? 'Salas en vivo · Chat · SQLite local' : 'Live Rooms · Chat · Local SQLite',
      title: isEs
        ? 'Juega en línea con chat, reloj y revisión colaborativa para profesores'
        : 'Play online with live chat, clocks & collaborative coach review',
      description: isEs
        ? 'Crea o únete a salas con enlace, mueve con clic o arrastre, conversa en vivo y revisa la partida con Stockfish + Maia-3 sincronizados. Cada sesión queda guardada y organizada por alumno en tu SQLite local.'
        : 'Create or join rooms via link, move by click or drag, chat live, and review together with synced Stockfish + Maia-3. Every session is archived locally in SQLite and organized by player or student.',
      ctaLabel: isEs ? 'Abrir Jugar en línea' : 'Open Play Online',
      highlights: isEs
        ? ['Chat y relojes en vivo', 'Revisión Stockfish + Maia-3', 'Archivo SQLite por alumno']
        : ['Live chat & clocks', 'Synced Stockfish + Maia-3', 'Local student archive'],
      icon: MessageSquare
    },
    {
      id: 'sim-live',
      image: asset('art/showcase/sim-live.webp'),
      route: '/following/compare?mode=sim',
      tabLabel: isEs ? 'Simulador & Clon' : 'Live Sim & Clone',
      eyebrow: 'Maia Neural ONNX · Monte Carlo',
      title: isEs
        ? 'Simula duelos jugada a jugada y juega contra cualquier clon'
        : 'Simulate move-by-move duels and play against any clone',
      description: isEs
        ? 'Libro real, perfil cognitivo, política neuronal Maia ONNX o Boltzmann MultiPV, curva Monte Carlo en vivo, Jugar vs Clon y Match de N partidas.'
        : 'Opening books, cognitive error profiles, Maia ONNX or Boltzmann MultiPV policy, live Monte Carlo curve, interactive Play vs Clone, and N-Game matches.',
      ctaLabel: isEs ? 'Abrir simulador en vivo' : 'Open Live Simulator',
      highlights: isEs
        ? ['Maia ONNX local', 'Jugar vs Clon', 'Match N partidas']
        : ['Local Maia ONNX', 'Play vs Clone', 'N-Game Series'],
      icon: Brain
    },
    {
      id: 'player-profile',
      image: asset('art/showcase/player-profile.webp'),
      route: '/following',
      tabLabel: isEs ? 'Perfil & FIDE' : 'Profile & FIDE',
      eyebrow: 'FIDE · Lichess · Chess.com Auto-Sync',
      title: isEs
        ? 'Radiografía de rivales: Elo FIDE, arquetipo y árbol de aperturas'
        : 'Rival scouting: FIDE Elo, archetype, and opening trees',
      description: isEs
        ? 'Sincroniza Elo oficial y edad FIDE, importa desde Lichess y Chess.com, mide precisión por fase y entrena errores con repetición espaciada (SRS).'
        : 'Sync official FIDE ratings and age, auto-import Lichess & Chess.com games, track phase accuracy, and drill mistakes with SRS.',
      ctaLabel: isEs ? 'Explorar jugadores' : 'Explore Players',
      highlights: isEs
        ? ['8 arquetipos Dorfman', 'Botón Jugar vs Clon', 'Entrenar errores SRS']
        : ['8 style archetypes', 'One-click Play vs Clone', 'SRS Mistake Trainer'],
      icon: Users
    },
    {
      id: 'opening-tree',
      image: asset('art/showcase/opening-tree.webp'),
      route: '/following',
      tabLabel: isEs ? 'Árbol Aperturas' : 'Opening Tree',
      eyebrow: isEs ? 'Repertorio Real · Blancas / Negras' : 'Real Repertoire · White / Black',
      title: isEs
        ? 'Árbol interactivo de aperturas con tasas de victoria jugada a jugada'
        : 'Interactive opening tree with move-by-move win/draw/loss bars',
      description: isEs
        ? 'Explora las respuestas reales de cada rival o alumno en tablero interactivo, filtra por color y accede al instante a las partidas exactas de cada línea.'
        : 'Explore each player’s real repertoire move by move on an interactive chessboard, filter by color, and jump straight into any underlying PGN game.',
      ctaLabel: isEs ? 'Explorar repertorios' : 'Explore Repertoires',
      highlights: isEs
        ? ['Barras V/E/D en vivo', 'Filtro Blancas y Negras', 'Salto directo a PGN']
        : ['Live W/D/L bars', 'White & Black splits', 'Direct PGN jump'],
      icon: GitBranch
    },
    {
      id: 'mistake-trainer',
      image: asset('art/showcase/mistake-trainer.webp'),
      route: '/following',
      tabLabel: isEs ? 'Entrenar Errores' : 'Mistake Trainer',
      eyebrow: isEs ? 'Repetición Espaciada (SRS)' : 'Spaced Repetition (SRS)',
      title: isEs
        ? 'Convierte tus blunders reales en ejercicios interactivos SRS'
        : 'Turn your real tournament blunders into SRS puzzles',
      description: isEs
        ? 'Rookmark extrae automáticamente tus errores graves (??) e imprecisiones tras el análisis Stockfish para repasarlos sobre el tablero con pista y programación espaciada.'
        : 'Rookmark turns Stockfish-detected blunders and mistakes from your own games into interactive board puzzles scheduled with spaced repetition.',
      ctaLabel: isEs ? 'Entrenar sobre el tablero' : 'Practice Mistakes',
      highlights: isEs
        ? ['Cola SRS inteligente', 'Solo blunders / color', 'Pista y solución exacta']
        : ['Smart SRS queue', 'Filter blunders & color', 'Hints & engine solution'],
      icon: Target
    },
    {
      id: 'exercises-real-games',
      image: asset('art/showcase/exercises.webp'),
      route: '/exercises',
      tabLabel: isEs ? 'Ejercicios Reales' : 'Real-Game Exercises',
      eyebrow: isEs ? 'Partidas de tu base · Stockfish' : 'Your database games · Stockfish',
      title: isEs
        ? 'Ejercicios generados desde partidas reales, no puzzles genéricos'
        : 'Exercises generated from real games, not generic puzzles',
      description: isEs
        ? 'Cada posición sale de una partida analizada de la base que sigues. El plan equilibra aperturas, medio juego y finales, distinguiendo debilidades para corregir y refuerzos para mantener.'
        : 'Every position comes from an analyzed game in the database you follow. The plan balances openings, middlegame and endgames, separating weaknesses to fix from strengths to keep.',
      ctaLabel: isEs ? 'Abrir ejercicios' : 'Open Exercises',
      highlights: isEs
        ? ['Tu partida o biblioteca', 'Torneo, fase y motivo', 'Stockfish local']
        : ['Your game or library', 'Tournament, phase & reason', 'Local Stockfish'],
      icon: Dumbbell
    },
    {
      id: 'training-hub',
      image: asset('art/showcase/training-hub.webp'),
      route: '/training',
      tabLabel: isEs ? 'Entrenamiento' : 'Training & Sparring',
      eyebrow: isEs ? 'Plan por debilidades · Sparring vs Clon' : 'Weakness Plans · Clone Sparring',
      title: isEs
        ? 'Detecta debilidades reales y practica sparring directo contra un clon'
        : 'Detect real weaknesses and spar directly against a calibrated clone',
      description: isEs
        ? 'Rookmark agrupa los patrones donde pierdes puntos en tus propias partidas y prepara posiciones exactas para jugarlas contra un clon calibrado a tu nivel.'
        : 'Rookmark detects the recurring patterns costing you points in real games and launches targeted sparring positions against a calibrated clone.',
      ctaLabel: isEs ? 'Abrir entrenamiento' : 'Open Training Hub',
      highlights: isEs
        ? ['Debilidades automáticas', 'Niveles de clon', 'Salto a sparring']
        : ['Auto-detected weaknesses', 'Clone Elo presets', 'One-click sparring'],
      icon: Target
    },
    {
      id: 'analysis-workbench',
      image: asset('art/showcase/analysis-workbench.webp'),
      route: '/analysis',
      tabLabel: 'Stockfish WASM',
      eyebrow: isEs ? 'CPU Local · Maia-3 · Comentarista GM' : 'Local CPU · Maia-3 · GM Commentator',
      title: isEs
        ? 'Análisis multi-variante, Compás Maia-3 y comentarista didáctico'
        : 'Multi-PV analysis, Maia-3 Human Compass & GM commentator',
      description: isEs
        ? 'Analiza bibliotecas PGN en tu CPU sin subir partidas: Top-3 flechas, libro ECO, brillantes (!!), filtro DGT, Compás humano Maia-3 y búsqueda exacta por FEN.'
        : 'Batch-analyze PGN libraries on your CPU: Top-3 arrows, ECO classification, brilliant moves (!!), DGT anomaly filter, Maia-3 Human Compass, and FEN search.',
      ctaLabel: isEs ? 'Abrir análisis Stockfish' : 'Open Stockfish Lab',
      highlights: isEs
        ? ['Análisis en lote', 'Compás Maia-3', 'Comentarista GM IA']
        : ['Batch PGN analysis', 'Maia-3 Compass', 'Didactic GM AI'],
      icon: Cpu
    },
    {
      id: 'tournament-sim',
      image: asset('art/showcase/tournament-sim.webp'),
      route: '/tournaments',
      tabLabel: isEs ? 'Simulador Suizo' : 'Swiss Simulator',
      eyebrow: isEs ? 'Modelo Davidson · 3,000 Monte Carlo' : 'Davidson Model · 3,000 Monte Carlo',
      title: isEs
        ? 'Pronóstico probabilístico de torneos suizos y Escenario Real'
        : 'Probabilistic Swiss forecasts & Realistic Scenario',
      description: isEs
        ? 'Combina Elo FIDE con calibración Stockfish, simula hasta 3,000 torneos con Buchholz Cut-1, proyecta batacazos y exporta informes GM en HTML.'
        : 'Blends FIDE Elo with Stockfish calibration, runs up to 3,000 Swiss simulations with Buchholz Cut-1, flags upsets, and exports HTML forecasts.',
      ctaLabel: isEs ? 'Ver torneos y simulador' : 'Open Swiss Simulator',
      highlights: isEs
        ? ['Escenario Real + batacazos', 'Podio y Top 5 %', 'Informe HTML portátil']
        : ['Realistic Scenario', 'Champion / Podium %', 'Portable HTML report'],
      icon: Trophy
    },
    {
      id: 'h2h-compare',
      image: asset('art/showcase/h2h-compare.webp'),
      route: '/following/compare',
      tabLabel: isEs ? 'Duelo H2H' : 'H2H Compare',
      eyebrow: isEs ? 'Cara a Cara · SQLite + IA' : 'Head-to-Head · SQLite + AI',
      title: isEs
        ? 'Compara rivales lado a lado y prepara la partida en minutos'
        : 'Side-by-side Head-to-Head scouting and pre-game Match Prep',
      description: isEs
        ? 'Contrasta Elo FIDE, fuerza estimada, precisión por fase, ejes táctico-posicionales, historial directo y veredicto comparativo IA entre dos jugadores.'
        : 'Compare FIDE Elo, estimated strength, phase accuracy, tactical/positional profile, direct H2H history, and AI matchup verdict between any two players.',
      ctaLabel: isEs ? 'Comparar jugadores' : 'Compare Players',
      highlights: isEs
        ? ['Métricas lado a lado', 'Split por fase y estilo', 'Plan pre-partida IA']
        : ['Side-by-side metrics', 'Phase & style split', 'AI Match Prep report'],
      icon: Swords
    },
    {
      id: 'clubs-hub',
      image: asset('art/showcase/clubs-hub.webp'),
      route: '/clubs',
      tabLabel: isEs ? 'Clubes' : 'Clubs',
      eyebrow: isEs ? 'Ranking de Clubes · Fusión de duplicados' : 'Club Rankings · Roster Dedupe',
      title: isEs
        ? 'Rankings de clubes, plantillas y rendimiento agregado por país'
        : 'Club leaderboards, rosters & aggregate performance by country',
      description: isEs
        ? 'Compara academias y clubes por cantidad de jugadores, Elo promedio, titulados y rendimiento en torneos, con detección y fusión limpia de nombres duplicados.'
        : 'Compare academies and clubs by roster size, average Elo, titled players, and tournament performance, with smart duplicate club merging.',
      ctaLabel: isEs ? 'Explorar clubes' : 'Explore Clubs',
      highlights: isEs
        ? ['Top clubes por Elo', 'Filtros por país', 'Fusión de duplicados']
        : ['Top clubs by Elo', 'Country filters', 'Duplicate merging'],
      icon: Building2
    },
    {
      id: 'sql-assistant',
      image: asset('art/showcase/sql-assistant.webp'),
      route: '/assistant',
      tabLabel: isEs ? 'Asistente IA' : 'AI Assistant',
      eyebrow: 'SQLite + Stockfish WASM + SVG',
      title: isEs
        ? 'Consulta tu base SQLite y evalúa variantes en lenguaje natural'
        : 'Query SQLite & check positions in natural language',
      description: isEs
        ? 'Usa tu clave OpenRouter directo en el navegador: el agente ejecuta SQL seguro, invoca Stockfish WASM, genera gráficos SVG y guarda tu historial.'
        : 'Use your OpenRouter key in-browser: runs read-only SQL, Stockfish WASM tools, live SVG charts, and persists multi-session history.',
      ctaLabel: isEs ? 'Abrir Asistente IA' : 'Open AI Assistant',
      highlights: isEs
        ? ['6 herramientas SQL + Motor', 'Gráficos SVG en vivo', 'Historial persistente']
        : ['6 SQL + Engine tools', 'Live SVG charts', 'Saved chat history'],
      icon: Database
    }
  ]

  const slides: CarouselSlide[] = includeHeroSlide
    ? [
        {
          id: 'overview',
          isHero: true,
          image: asset('art/rookmark-hero.webp'),
          route: '/following/compare?mode=sim',
          tabLabel: isEs ? 'Inicio' : 'Overview',
          eyebrow: heroEyebrow ?? (isEs ? 'Privado. Local. Tuyo.' : 'Private. Local. Yours.'),
          title:
            heroTitle ??
            (isEs
              ? 'Torneos, simulación y análisis de ajedrez en un solo lugar.'
              : 'Tournaments, simulation, and chess analysis in one place.'),
          description:
            heroSubtitle ??
            (isEs
              ? 'Simula duelos entre clones con Maia ONNX, juega contra tu clon, predice torneos suizos Monte Carlo, analiza PGN con Stockfish WASM y consulta SQLite con IA. Local-first.'
              : 'Simulate live clone duels with Maia ONNX, play against player clones, predict Swiss tournaments, analyze PGNs with Stockfish WASM, and query SQLite with AI — local-first.'),
          ctaLabel: importLabel ?? (isEs ? 'Importar torneo' : 'Import tournament'),
          highlights: [],
          icon: Sparkles
        },
        ...featureSlides
      ]
    : featureSlides

  const slideCount = slides.length
  const safeIndex = activeIndex < slideCount ? activeIndex : 0
  const current = slides[safeIndex] ?? slides[0]

  useEffect(() => {
    // Auto-rotation disabled by default so the landing view stays calm;
    // slides advance strictly on explicit user interaction (buttons, dots, or arrows).
    void paused
    void lightboxOpen
    void slideCount
  }, [paused, lightboxOpen, slideCount])

  useEffect(() => {
    if (!lightboxOpen) return
    const onEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setLightboxOpen(false)
      if (event.key === 'ArrowRight') {
        setActiveIndex((prev) => {
          const next = (prev + 1) % slideCount
          return slides[next]?.isHero && slideCount > 1 ? (next + 1) % slideCount : next
        })
      }
      if (event.key === 'ArrowLeft') {
        setActiveIndex((prev) => {
          const next = (prev - 1 + slideCount) % slideCount
          return slides[next]?.isHero && slideCount > 1 ? (next - 1 + slideCount) % slideCount : next
        })
      }
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [lightboxOpen, slideCount, slides])

  const goPrev = () => setActiveIndex((prev) => (prev - 1 + slideCount) % slideCount)
  const goNext = () => setActiveIndex((prev) => (prev + 1) % slideCount)

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goPrev()
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      goNext()
    }
  }

  return (
    <section
      className="hero-carousel"
      aria-roledescription="carousel"
      aria-label={isEs ? 'Presentación interactiva de Rookmark' : 'Rookmark interactive showcase'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={handleKeyDown}
    >
      <div className={`hero-carousel__card ${current.isHero ? 'is-hero' : 'is-feature'}`}>
        <button
          type="button"
          className="showcase-nav showcase-nav--prev"
          onClick={goPrev}
          aria-label={isEs ? 'Diapositiva anterior' : 'Previous slide'}
        >
          <ChevronLeft size={20} />
        </button>

        <div className="hero-carousel__copy">
          <span className="eyebrow">
            <span className="privacy-dot" />
            {current.eyebrow}
          </span>

          {current.isHero ? <h1>{current.title}</h1> : <h2>{current.title}</h2>}
          <p>{current.description}</p>

          {current.highlights.length > 0 ? (
            <div className="hero-carousel__chips">
              {current.highlights.map((item) => (
                <span key={item} className="hero-carousel__chip">
                  {item}
                </span>
              ))}
            </div>
          ) : null}

          <div className="hero-carousel__actions">
            {current.isHero ? (
              <>
                {onImport ? (
                  <button type="button" className="button button--primary" onClick={onImport}>
                    <Upload size={16} />
                    {current.ctaLabel}
                  </button>
                ) : null}
                <button type="button" className="button button--glass" onClick={() => navigate('/analysis')}>
                  <BarChart3 size={16} />
                  {analyzeLabel ?? (isEs ? 'Analizar partida' : 'Analyze a game')}
                </button>
                {onLoadDemo ? (
                  <button type="button" className="button button--glass" onClick={onLoadDemo} disabled={seeding}>
                    <Sparkles size={15} />
                    {seeding ? (isEs ? 'Cargando…' : 'Loading…') : (demoLabel ?? (isEs ? 'Probar demo' : 'Try demo'))}
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <button type="button" className="button button--primary" onClick={() => navigate(current.route)}>
                  {current.ctaLabel}
                  <ArrowRight size={16} />
                </button>
                <button type="button" className="button button--glass" onClick={() => setLightboxOpen(true)}>
                  <Maximize2 size={15} />
                  {isEs ? 'Ampliar captura' : 'Expand view'}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="hero-carousel__media">
          {current.isHero ? (
            <div className="hero-carousel__artwork" aria-hidden="true">
              <img src={current.image} alt="" fetchPriority="high" />
              <div className="hero__stamp">
                <img src={asset('icons/rookmark-mark.png')} alt="" />
                <span>Rookmark</span>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="hero-carousel__shot"
              onClick={() => setLightboxOpen(true)}
              aria-label={isEs ? `Ampliar captura de ${current.tabLabel}` : `Expand ${current.tabLabel} screenshot`}
            >
              <img
                key={current.id}
                src={current.image}
                alt={`${current.tabLabel} — ${current.title}`}
                loading="eager"
                decoding="async"
                width={1280}
                height={800}
              />
              <span className="hero-carousel__zoom-pill">
                <Maximize2 size={13} />
                {isEs ? 'Ampliar' : 'Zoom'}
              </span>
            </button>
          )}
        </div>

        <button
          type="button"
          className="showcase-nav showcase-nav--next"
          onClick={goNext}
          aria-label={isEs ? 'Siguiente diapositiva' : 'Next slide'}
        >
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="showcase-footer">
        <div className="showcase-dots" aria-label={isEs ? 'Indicador de diapositivas' : 'Slide indicators'}>
          {slides.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              className={`showcase-dot ${idx === safeIndex ? 'is-active' : ''}`}
              onClick={() => setActiveIndex(idx)}
              title={slide.tabLabel}
              aria-label={slide.tabLabel}
              aria-current={idx === safeIndex ? 'true' : undefined}
            />
          ))}
        </div>
        <span className="showcase-counter" aria-live="polite">
          {safeIndex + 1} / {slideCount} · {current.tabLabel}
        </span>
      </div>

      {lightboxOpen && !current.isHero ? (
        <div
          className="showcase-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={current.title}
          onClick={() => setLightboxOpen(false)}
        >
          <div className="showcase-lightbox__dialog" onClick={(e) => e.stopPropagation()}>
            <div className="showcase-lightbox__top">
              <div>
                <span className="soft-badge">{current.eyebrow}</span>
                <strong>{current.title}</strong>
              </div>
              <button
                type="button"
                className="showcase-lightbox__close"
                onClick={() => setLightboxOpen(false)}
                aria-label={isEs ? 'Cerrar vista ampliada' : 'Close zoom view'}
              >
                <X size={18} />
              </button>
            </div>
            <div className="showcase-lightbox__body">
              <button
                type="button"
                className="showcase-nav showcase-nav--prev"
                onClick={goPrev}
                aria-label={isEs ? 'Anterior' : 'Previous'}
              >
                <ChevronLeft size={22} />
              </button>
              <img src={current.image} alt={current.title} />
              <button
                type="button"
                className="showcase-nav showcase-nav--next"
                onClick={goNext}
                aria-label={isEs ? 'Siguiente' : 'Next'}
              >
                <ChevronRight size={22} />
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
