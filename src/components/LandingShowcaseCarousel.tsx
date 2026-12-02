import { useEffect, useState, type KeyboardEvent } from 'react'
import {
  ArrowRight,
  Brain,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Maximize2,
  Sparkles,
  Trophy,
  Users,
  X
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { asset } from '../lib/assets'

interface ShowcaseSlide {
  id: string
  image: string
  route: string
  urlLabel: string
  tabLabel: string
  badge: string
  title: string
  description: string
  ctaLabel: string
  highlights: string[]
  icon: typeof Brain
}

interface LandingShowcaseCarouselProps {
  isEs: boolean
  onLoadDemo?: () => void
  onImport?: () => void
  compact?: boolean
}

export function LandingShowcaseCarousel({
  isEs,
  onLoadDemo,
  onImport,
  compact = false
}: LandingShowcaseCarouselProps) {
  const navigate = useNavigate()
  const [activeIndex, setActiveIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)

  const slides: ShowcaseSlide[] = [
    {
      id: 'sim-live',
      image: asset('art/showcase/sim-live.webp'),
      route: '/following/compare?mode=sim',
      urlLabel: 'rookmark.app/#/following/compare?mode=sim',
      tabLabel: isEs ? 'Simulador en Vivo & Clon' : 'Live Match & Play Clone',
      badge: isEs ? 'Maia Neural ONNX + Monte Carlo' : 'Maia Neural ONNX + Monte Carlo',
      title: isEs
        ? 'Simula duelos jugada a jugada y juega contra el clon de cualquier rival'
        : 'Simulate live move-by-move duels and play against any player clone',
      description: isEs
        ? 'Combina repertorio real, perfil cognitivo de error/complejidad y política neuronal Maia ONNX o Boltzmann MultiPV con proyección Monte Carlo en vivo, Jugar vs Clon (modo entrenamiento) y Match de N partidas.'
        : 'Blends opening books, complexity-aware error profiles, and Maia ONNX or Boltzmann MultiPV selection with live Monte Carlo odds, interactive Play vs Clone training mode, and N-Game Match Series.',
      ctaLabel: isEs ? 'Abrir simulador en vivo' : 'Open Live Simulator',
      highlights: isEs
        ? ['Maia Neural ONNX en navegador', 'Jugar vs Clon interactivo', 'Match N partidas alternando colores']
        : ['Browser Maia Neural ONNX', 'Interactive Play vs Clone', 'Alternating N-Game Match Series'],
      icon: Brain
    },
    {
      id: 'player-profile',
      image: asset('art/showcase/player-profile.webp'),
      route: '/following',
      urlLabel: 'rookmark.app/#/following',
      tabLabel: isEs ? 'Perfil, FIDE & Repertorio' : 'Player Profile & FIDE',
      badge: isEs ? 'FIDE + Lichess / Chess.com Auto-Sync' : 'FIDE + Lichess / Chess.com Auto-Sync',
      title: isEs
        ? 'Radiografía completa de rivales y alumnos: Elo FIDE, arquetipo y árbol de aperturas'
        : 'Full rival & student scouting: FIDE Elo, style archetype, and opening trees',
      description: isEs
        ? 'Sincroniza Elo oficial (Clásico/Rápido/Blitz) y edad FIDE, importa partidas automáticamente desde Lichess y Chess.com, mide precisión por fase y detecta 8 arquetipos de estilo (Dorfman e iniciativa).'
        : 'Sync official FIDE ratings (Standard/Rapid/Blitz) and age, auto-import games from Lichess and Chess.com, measure phase accuracy, and classify 8 archetypes.',
      ctaLabel: isEs ? 'Explorar jugadores' : 'Explore Players',
      highlights: isEs
        ? ['8 arquetipos + eje Dorfman', 'Botón directo Jugar vs Clon', 'Entrenamiento SRS de errores propios']
        : ['8 style archetypes', 'One-click Play vs Clone', 'Spaced-repetition Mistake Trainer'],
      icon: Users
    },
    {
      id: 'analysis-workbench',
      image: asset('art/showcase/analysis-workbench.webp'),
      route: '/analysis',
      urlLabel: 'rookmark.app/#/analysis',
      tabLabel: isEs ? 'Stockfish WASM & PGN' : 'Stockfish WASM & PGN',
      badge: isEs ? 'Motor local WASM + Comentarista GM' : 'Local WASM Engine + GM Commentator',
      title: isEs
        ? 'Análisis multi-variante en tu CPU, buscador de posiciones FEN y entrenador SRS'
        : 'Multi-PV CPU analysis, FEN position search, and Mistake Trainer',
      description: isEs
        ? 'Evalúa bibliotecas PGN completas sin subir partidas: Top-3 flechas y líneas en vivo, detección ECO, jugadas brillantes (!!), filtro de anomalías DGT, búsqueda exacta por posición FEN y comentarista didáctico GM.'
        : 'Analyze whole PGN libraries without uploading a single game: Top-3 engine arrows, ECO classification, brilliant moves (!!), DGT anomaly filtering, FEN search, and GM commentator.',
      ctaLabel: isEs ? 'Abrir análisis Stockfish' : 'Open Stockfish Lab',
      highlights: isEs
        ? ['Análisis en lote sin servidor', 'Búsqueda por posición (FEN)', 'Comentarista didáctico GM IA']
        : ['Zero-server batch analysis', 'FEN Position Search', 'Didactic GM AI commentator'],
      icon: Cpu
    },
    {
      id: 'tournament-sim',
      image: asset('art/showcase/tournament-sim.webp'),
      route: '/tournaments',
      urlLabel: 'rookmark.app/#/tournament',
      tabLabel: isEs ? 'Simulador Suizo & Podio' : 'Swiss Simulator & Odds',
      badge: isEs ? 'Modelo Davidson + 3,000 Monte Carlo' : 'Davidson Model + 3,000 Monte Carlo',
      title: isEs
        ? 'Pronóstico probabilístico de torneos suizos y Escenario Real ronda por ronda'
        : 'Probabilistic Swiss forecasts and round-by-round Realistic Scenario',
      description: isEs
        ? 'Calibra fuerza real integrando Elo FIDE y Stockfish, simula hasta 3,000 torneos suizos completos con desempate Buchholz Cut-1, proyecta batacazos y exporta informes GM interactivos en HTML.'
        : 'Blends FIDE Elo with calibrated Stockfish strength, runs up to 3,000 Swiss simulations with Buchholz Cut-1 tiebreaks, flags upsets, and exports HTML GM forecasts.',
      ctaLabel: isEs ? 'Ver torneos y simulador' : 'Explore Swiss Simulator',
      highlights: isEs
        ? ['Escenario Real con batacazos', 'Cuotas Campeón / Podio / Top 5', 'Informe completo HTML portátil']
        : ['Realistic Scenario & upsets', 'Champion / Podium / Top-5 odds', 'Portable HTML forecast report'],
      icon: Trophy
    },
    {
      id: 'sql-assistant',
      image: asset('art/showcase/sql-assistant.webp'),
      route: '/assistant',
      urlLabel: 'rookmark.app/#/assistant',
      tabLabel: isEs ? 'Asistente SQL + Stockfish IA' : 'SQL + Stockfish AI Agent',
      badge: isEs ? 'SQLite + Stockfish WASM + Gráficos SVG' : 'SQLite + Stockfish WASM + SVG Charts',
      title: isEs
        ? 'Consulta tu base SQLite y evalúa partidas en lenguaje natural con historial guardado'
        : 'Query your SQLite database and inspect Stockfish lines in natural language',
      description: isEs
        ? 'Conecta tu clave OpenRouter directo en el navegador: el agente ejecuta SQL de solo lectura, busca posiciones con Stockfish WASM, genera gráficos SVG comparativos y guarda tus sesiones localmente.'
        : 'Connect your OpenRouter key directly in the browser: the agent runs read-only SQL, invokes Stockfish WASM tools, renders SVG charts, and persists sessions locally.',
      ctaLabel: isEs ? 'Abrir Asistente IA' : 'Open AI Assistant',
      highlights: isEs
        ? ['6 herramientas SQL + Stockfish WASM', 'Gráficos SVG y tablas HTML en vivo', 'Historial multi-sesión en SQLite']
        : ['6 SQL + Stockfish WASM tools', 'Live SVG charts & HTML tables', 'Persistent multi-session history'],
      icon: Database
    }
  ]

  const slideCount = slides.length
  const current = slides[activeIndex] ?? slides[0]

  useEffect(() => {
    if (paused || lightboxOpen) return
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slideCount)
    }, 6500)
    return () => window.clearInterval(timer)
  }, [paused, lightboxOpen, slideCount])

  useEffect(() => {
    if (!lightboxOpen) return
    const onEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setLightboxOpen(false)
      if (event.key === 'ArrowRight') setActiveIndex((prev) => (prev + 1) % slideCount)
      if (event.key === 'ArrowLeft') setActiveIndex((prev) => (prev - 1 + slideCount) % slideCount)
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [lightboxOpen, slideCount])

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
      className={`landing-showcase ${compact ? 'landing-showcase--compact' : ''}`}
      aria-roledescription="carousel"
      aria-label={isEs ? 'Galería interactiva de Rookmark' : 'Rookmark interactive feature showcase'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={handleKeyDown}
    >
      <div className="landing-showcase__header">
        <div>
          <span className="kicker">
            <Sparkles size={13} />
            {isEs ? 'En acción · Capturas reales' : 'In Action · Live Workbench Tour'}
          </span>
          <h2>
            {isEs
              ? 'Lo más potente de Rookmark, por dentro'
              : 'Inside Rookmark’s flagship capabilities'}
          </h2>
        </div>

        <div className="showcase-tabs" role="tablist" aria-label={isEs ? 'Funciones destacadas' : 'Featured modules'}>
          {slides.map((slide, idx) => {
            const Icon = slide.icon
            const active = idx === activeIndex
            return (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`showcase-tab ${active ? 'is-active' : ''}`}
                onClick={() => setActiveIndex(idx)}
              >
                <Icon size={14} />
                <span>{slide.tabLabel}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="showcase-stage">
        <div className="showcase-frame">
          <div className="showcase-chrome">
            <div className="showcase-chrome__dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="showcase-chrome__url">{current.urlLabel}</span>
            <button
              type="button"
              className="showcase-chrome__zoom"
              onClick={() => setLightboxOpen(true)}
              aria-label={isEs ? 'Ampliar captura' : 'Expand screenshot'}
              title={isEs ? 'Ampliar captura' : 'Expand screenshot'}
            >
              <Maximize2 size={14} />
              <span>{isEs ? 'Ampliar' : 'Zoom'}</span>
            </button>
          </div>

          <div className="showcase-viewport">
            <button
              type="button"
              className="showcase-nav showcase-nav--prev"
              onClick={goPrev}
              aria-label={isEs ? 'Captura anterior' : 'Previous screenshot'}
            >
              <ChevronLeft size={20} />
            </button>

            <button
              type="button"
              className="showcase-image-btn"
              onClick={() => setLightboxOpen(true)}
              aria-label={isEs ? `Ampliar ${current.tabLabel}` : `Expand ${current.tabLabel}`}
            >
              <img
                key={current.id}
                src={current.image}
                alt={`${current.tabLabel} — ${current.title}`}
                loading={activeIndex === 0 ? 'eager' : 'lazy'}
                decoding="async"
                width={1024}
                height={640}
              />
            </button>

            <button
              type="button"
              className="showcase-nav showcase-nav--next"
              onClick={goNext}
              aria-label={isEs ? 'Siguiente captura' : 'Next screenshot'}
            >
              <ChevronRight size={20} />
            </button>
          </div>
        </div>

        <div className="showcase-caption">
          <div className="showcase-caption__main">
            <span className="soft-badge">{current.badge}</span>
            <h3>{current.title}</h3>
            <p>{current.description}</p>
            <div className="showcase-caption__bullets">
              {current.highlights.map((item) => (
                <span key={item} className="showcase-bullet">
                  {item}
                </span>
              ))}
            </div>
          </div>

          <div className="showcase-caption__actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => navigate(current.route)}
            >
              {current.ctaLabel}
              <ArrowRight size={16} />
            </button>
            {onLoadDemo ? (
              <button type="button" className="button button--outline" onClick={onLoadDemo}>
                <Sparkles size={15} />
                {isEs ? 'Probar con torneo demo' : 'Try with demo tournament'}
              </button>
            ) : null}
            {onImport ? (
              <button type="button" className="button button--ghost button--sm" onClick={onImport}>
                {isEs ? 'Importar mis archivos' : 'Import my files'}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="showcase-dots" aria-label={isEs ? 'Indicador de diapositivas' : 'Slide indicators'}>
        {slides.map((slide, idx) => (
          <button
            key={slide.id}
            type="button"
            className={`showcase-dot ${idx === activeIndex ? 'is-active' : ''}`}
            onClick={() => setActiveIndex(idx)}
            aria-label={`${idx + 1}. ${slide.tabLabel}`}
            aria-current={idx === activeIndex ? 'true' : undefined}
          />
        ))}
        <span className="showcase-counter">
          {activeIndex + 1} / {slideCount}
        </span>
      </div>

      {lightboxOpen ? (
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
                <span className="soft-badge">{current.badge}</span>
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
