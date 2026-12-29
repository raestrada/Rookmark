import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { IntlProvider } from 'react-intl'
import en from '../i18n/messages/en.json'
import es from '../i18n/messages/es.json'

type LocaleCatalog = Record<string, string>

const loadedCatalogs: Record<string, LocaleCatalog> = {
  en,
  es
}

const localeLoaders: Record<string, () => Promise<{ default: LocaleCatalog }>> = {
  'pt-BR': () => import('../i18n/messages/pt-BR.json'),
  fr: () => import('../i18n/messages/fr.json'),
  de: () => import('../i18n/messages/de.json'),
  ru: () => import('../i18n/messages/ru.json'),
  ar: () => import('../i18n/messages/ar.json'),
  hi: () => import('../i18n/messages/hi.json'),
  'zh-Hans': () => import('../i18n/messages/zh-Hans.json'),
  ja: () => import('../i18n/messages/ja.json'),
  id: () => import('../i18n/messages/id.json')
}

export const LOCALES = [
  { code: 'en', name: 'English', native: 'English', dir: 'ltr' },
  { code: 'es', name: 'Spanish', native: 'Español', dir: 'ltr' },
  { code: 'pt-BR', name: 'Portuguese (Brazil)', native: 'Português (Brasil)', dir: 'ltr' },
  { code: 'zh-Hans', name: 'Chinese (Simplified)', native: '简体中文', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', native: 'العربية', dir: 'rtl' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', dir: 'ltr' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia', dir: 'ltr' },
  { code: 'fr', name: 'French', native: 'Français', dir: 'ltr' },
  { code: 'ja', name: 'Japanese', native: '日本語', dir: 'ltr' },
  { code: 'ru', name: 'Russian', native: 'Русский', dir: 'ltr' },
  { code: 'de', name: 'German', native: 'Deutsch', dir: 'ltr' }
] as const

interface LocaleContextValue {
  locale: string
  dir: 'ltr' | 'rtl'
  setLocale: (code: string) => void
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

function normalizeLocale(input: string | null | undefined): string {
  if (!input) return 'en'
  const exact = LOCALES.find((locale) => locale.code.toLowerCase() === input.toLowerCase())
  if (exact) return exact.code
  const language = input.toLowerCase().split('-')[0]
  if (language === 'pt') return 'pt-BR'
  if (language === 'zh') return 'zh-Hans'
  return LOCALES.find((locale) => locale.code.toLowerCase().split('-')[0] === language)?.code ?? 'en'
}

function initialLocale(): string {
  const fromUrl = new URLSearchParams(window.location.search).get('lang')
  const stored = localStorage.getItem('rookmark.locale')
  return normalizeLocale(fromUrl ?? stored ?? navigator.languages?.[0] ?? navigator.language)
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<string>(initialLocale)
  const [catalogVersion, setCatalogVersion] = useState(0)
  const localeMeta = LOCALES.find((item) => item.code === locale) ?? LOCALES[0]
  const dir = localeMeta.dir

  useEffect(() => {
    if (loadedCatalogs[locale]) return
    const loader = localeLoaders[locale]
    if (!loader) return
    let active = true
    loader()
      .then((mod) => {
        if (!active) return
        loadedCatalogs[locale] = mod.default
        setCatalogVersion((v) => v + 1)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [locale])

  const messages = useMemo(
    () => ({ ...(loadedCatalogs.en ?? {}), ...(loadedCatalogs[locale] ?? {}) }),
    [locale, catalogVersion]
  )

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = dir
    const isEs = locale.startsWith('es')
    document.title = isEs
      ? 'Rookmark — Simulador de Clones (Maia ONNX), Torneos Suizos, Stockfish PGN y Asistente IA'
      : locale.startsWith('en')
        ? 'Rookmark — Live Chess Clone Simulator (Maia ONNX), Swiss Predictor, Stockfish PGN & AI Coach'
        : `Rookmark — ${messages['brand.tagline'] ?? 'Your chess. Bookmarked.'}`
    const metaDesc = document.querySelector('meta[name="description"]')
    if (metaDesc) {
      metaDesc.setAttribute(
        'content',
        isEs
          ? 'Laboratorio de ajedrez local-first en tu navegador: simula partidas en vivo entre clones (Maia Neural ONNX + Boltzmann) o juega contra tu clon, predice torneos suizos con Monte Carlo, analiza PGN en lote con Stockfish WASM y consulta tu SQLite con IA.'
          : (messages['home.subtitle'] ?? '')
      )
    }
    localStorage.setItem('rookmark.locale', locale)
    const url = new URL(window.location.href)
    if (locale === 'en') url.searchParams.delete('lang')
    else url.searchParams.set('lang', locale)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [locale, dir, messages])

  const setLocale = (code: string) => setLocaleState(normalizeLocale(code))

  return (
    <LocaleContext.Provider value={{ locale, dir: dir as 'ltr' | 'rtl', setLocale }}>
      <IntlProvider
        locale={locale}
        defaultLocale="en"
        messages={messages}
        onError={(error) => {
          if (import.meta.env.DEV && error.code !== 'MISSING_TRANSLATION') {
            console.warn('[intl]', error.message)
          }
        }}
      >
        {children}
      </IntlProvider>
    </LocaleContext.Provider>
  )
}

export function useLocale(): LocaleContextValue {
  const context = useContext(LocaleContext)
  if (!context) throw new Error('useLocale must be used inside LocaleProvider')
  return context
}
