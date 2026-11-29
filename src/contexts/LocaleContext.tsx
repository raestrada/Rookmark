import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { IntlProvider } from 'react-intl'
import en from '../i18n/messages/en.json'
import es from '../i18n/messages/es.json'
import ptBR from '../i18n/messages/pt-BR.json'
import fr from '../i18n/messages/fr.json'
import de from '../i18n/messages/de.json'
import ru from '../i18n/messages/ru.json'
import ar from '../i18n/messages/ar.json'
import hi from '../i18n/messages/hi.json'
import zhHans from '../i18n/messages/zh-Hans.json'
import ja from '../i18n/messages/ja.json'
import id from '../i18n/messages/id.json'

const catalogs: Record<string, Record<string, string>> = {
  en,
  es,
  'pt-BR': ptBR,
  fr,
  de,
  ru,
  ar,
  hi,
  'zh-Hans': zhHans,
  ja,
  id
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
  const localeMeta = LOCALES.find((item) => item.code === locale) ?? LOCALES[0]
  const dir = localeMeta.dir
  const messages = useMemo(
    () => ({ ...(catalogs.en ?? {}), ...(catalogs[locale] ?? {}) }),
    [locale]
  )

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = dir
    const isEs = locale.startsWith('es')
    const localized = { ...(catalogs.en ?? {}), ...(catalogs[locale] ?? {}) }
    document.title = isEs
      ? 'Rookmark — Visor de Chess-Results, Análisis PGN con Stockfish y Entrenador IA Local'
      : locale.startsWith('en')
        ? 'Rookmark — Chess-Results Viewer, Local Stockfish PGN Analyzer & AI Chess Coach'
        : `Rookmark — ${localized['brand.tagline'] ?? 'Your chess. Bookmarked.'}`
    const metaDesc = document.querySelector('meta[name="description"]')
    if (metaDesc && isEs) {
      metaDesc.setAttribute(
        'content',
        'Visor moderno y 100% local para torneos Chess-Results (Excel/CSV), análisis PGN en lote con Stockfish WASM, gráficos de evolución FIDE y Entrenador IA con OpenRouter. Gratis, SQLite privado en tu navegador.'
      )
    }
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', localized['home.subtitle'] ?? '')
    localStorage.setItem('rookmark.locale', locale)
    const url = new URL(window.location.href)
    if (locale === 'en') url.searchParams.delete('lang')
    else url.searchParams.set('lang', locale)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [locale, dir])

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
