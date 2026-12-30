import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Info,
  Languages,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  Moon,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tablet,
  Upload
} from 'lucide-react'
import { useIntl } from 'react-intl'
import { useSearchParams } from 'react-router-dom'
import { useLocale, LOCALES } from '../contexts/LocaleContext'
import { useTheme, type ThemeChoice } from '../contexts/ThemeContext'
import { useDatabase } from '../contexts/DatabaseContext'
import { useToast } from '../contexts/ToastContext'
import { useConfirm } from '../contexts/ConfirmContext'
import { RookmarkDatabase } from '../db/database'
import { paintFrame } from '../lib/asyncYield'
import { cx } from '../lib/utils'
import { readForceTablet, saveForceTablet } from '../lib/viewMode'
import { AiStatusStrip, useOpenRouterConfig } from '../components/AiStatusStrip'
import { GoogleDriveBackup } from '../components/GoogleDriveBackup'

type SettingsTab = 'general' | 'data' | 'ai' | 'about'

function parseSettingsTab(raw: string | null): SettingsTab {
  if (raw === 'data' || raw === 'ai' || raw === 'about') return raw
  return 'general'
}

function formatBytes(value: number): string {
  if (!value) return '0 MB'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)))
  return `${(value / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`
}

export function SettingsPage() {
  const intl = useIntl()
  const [params, setParams] = useSearchParams()
  const { locale, setLocale } = useLocale()
  const { theme, setTheme } = useTheme()
  const { db, refresh } = useDatabase()
  const { showToast } = useToast()
  const confirm = useConfirm()
  const restoreRef = useRef<HTMLInputElement>(null)
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null)
  const [persistent, setPersistent] = useState<boolean | null>(null)
  const [forceTablet, setForceTabletState] = useState(readForceTablet)
  const [busyAction, setBusyAction] = useState<'export' | 'restore' | 'reset' | null>(null)
  const { apiKey, setApiKey, model, setModel } = useOpenRouterConfig()
  const isEs = locale.startsWith('es')
  const activeTab = parseSettingsTab(params.get('tab'))

  const setActiveTab = (tab: SettingsTab) => {
    const next = new URLSearchParams(params)
    if (tab === 'general') next.delete('tab')
    else next.set('tab', tab)
    setParams(next, { replace: true })
  }

  useEffect(() => {
    RookmarkDatabase.storageEstimate().then(setEstimate)
    navigator.storage
      ?.persisted?.()
      .then(setPersistent)
      .catch(() => setPersistent(null))
  }, [])

  const requestPersistence = async () => {
    const granted = await RookmarkDatabase.requestPersistence()
    setPersistent(granted)
    showToast(
      intl.formatMessage({ id: granted ? 'settings.persistGranted' : 'settings.persistDenied' }),
      granted ? 'success' : 'error'
    )
  }

  const downloadBackup = async () => {
    if (busyAction) return
    setBusyAction('export')
    try {
      await paintFrame()
      const bytes = db.backup()
      const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      const date = new Date().toISOString().slice(0, 10)
      anchor.href = url
      anchor.download = `rookmark-${date}.sqlite`
      anchor.click()
      URL.revokeObjectURL(url)
    } finally {
      setBusyAction(null)
    }
  }

  const restore = async (file: File | undefined) => {
    if (!file || busyAction) return
    setBusyAction('restore')
    try {
      await paintFrame()
      const bytes = new Uint8Array(await file.arrayBuffer())
      await db.restore(bytes)
      showToast(intl.formatMessage({ id: 'settings.restoreDone' }), 'success')
      refresh()
    } catch {
      showToast(intl.formatMessage({ id: 'errors.backupFailed' }), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  const reset = async () => {
    if (busyAction) return
    const ok = await confirm({
      title: intl.formatMessage({ id: 'settings.reset' }),
      message: intl.formatMessage({ id: 'settings.resetConfirmation' }),
      confirmLabel: intl.formatMessage({ id: 'common.delete' }),
      cancelLabel: intl.formatMessage({ id: 'common.cancel' }),
      destructive: true
    })
    if (!ok) return
    setBusyAction('reset')
    try {
      await paintFrame()
      await db.clearAllData()
      refresh()
    } finally {
      setBusyAction(null)
    }
  }

  const themes: Array<{ value: ThemeChoice; label: string; icon: typeof Sun }> = [
    { value: 'system', label: 'settings.system', icon: Monitor },
    { value: 'light', label: 'settings.light', icon: Sun },
    { value: 'dark', label: 'settings.dark', icon: Moon }
  ]

  const changeLayout = (value: boolean) => {
    saveForceTablet(value)
    setForceTabletState(value)
  }

  const currentLocaleLabel = LOCALES.find((item) => item.code === locale)?.native ?? locale
  const currentThemeLabel = intl.formatMessage({
    id: theme === 'system' ? 'settings.system' : theme === 'light' ? 'settings.light' : 'settings.dark'
  })
  const aiConfigured = Boolean(apiKey.trim())
  const storageMeta = estimate ? formatBytes(estimate.usage) : isEs ? 'SQLite local' : 'Local SQLite'

  const tabs: Array<{
    id: SettingsTab
    label: string
    meta: string
    icon: typeof SlidersHorizontal
    activeDot?: boolean
  }> = [
    {
      id: 'general',
      label: isEs ? 'General y Apariencia' : 'General & Appearance',
      meta: `${currentLocaleLabel} · ${currentThemeLabel}`,
      icon: SlidersHorizontal
    },
    {
      id: 'data',
      label: isEs ? 'Datos y Respaldos' : 'Data & Backups',
      meta: storageMeta,
      icon: Database
    },
    {
      id: 'ai',
      label: isEs ? 'Asistente IA' : 'AI Assistant',
      meta: aiConfigured ? (isEs ? 'Activo' : 'Active') : isEs ? 'Sin configurar' : 'Not configured',
      icon: Sparkles,
      activeDot: aiConfigured
    },
    {
      id: 'about',
      label: intl.formatMessage({ id: 'settings.about' }),
      meta: `v${__APP_VERSION__}`,
      icon: Info
    }
  ]

  return (
    <div className="page settings-page">
      <header className="page-header">
        <div>
          <span className="kicker">Rookmark</span>
          <h1>{intl.formatMessage({ id: 'settings.title' })}</h1>
          <p>{intl.formatMessage({ id: 'settings.subtitle' })}</p>
        </div>
      </header>

      <div className="settings-shell">
        <nav className="settings-nav" role="tablist" aria-label={intl.formatMessage({ id: 'settings.title' })}>
          {tabs.map((tab) => {
            const Icon = tab.icon
            const isSelected = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`settings-tab-${tab.id}`}
                aria-selected={isSelected}
                aria-controls={`settings-panel-${tab.id}`}
                className={cx('settings-nav__item', isSelected && 'is-active')}
                onClick={() => setActiveTab(tab.id)}
              >
                <span className="settings-nav__icon" aria-hidden="true">
                  <Icon size={17} />
                </span>
                <span className="settings-nav__copy">
                  <strong>{tab.label}</strong>
                  <span className="settings-nav__meta">
                    {tab.activeDot ? <span className="settings-status-dot is-on" aria-hidden="true" /> : null}
                    {tab.meta}
                  </span>
                </span>
              </button>
            )
          })}
        </nav>

        <div
          id={`settings-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`settings-tab-${activeTab}`}
          className="settings-panel"
        >
          {activeTab === 'general' ? (
            <>
              <div className="settings-two-col">
                <section className="settings-card">
                  <div className="settings-card__title">
                    <Sun size={20} />
                    <div>
                      <h2>{intl.formatMessage({ id: 'settings.theme' })}</h2>
                    </div>
                  </div>
                  <div className="segmented">
                    {themes.map(({ value, label, icon: Icon }) => (
                      <button
                        key={value}
                        type="button"
                        className={theme === value ? 'is-selected' : ''}
                        onClick={() => setTheme(value)}
                      >
                        <Icon size={16} />
                        {intl.formatMessage({ id: label })}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="settings-card">
                  <div className="settings-card__title">
                    <Tablet size={20} />
                    <div>
                      <h2>{intl.formatMessage({ id: 'settings.layout' })}</h2>
                      <p>{intl.formatMessage({ id: 'settings.layoutCopy' })}</p>
                    </div>
                  </div>
                  <div className="segmented">
                    <button
                      type="button"
                      className={!forceTablet ? 'is-selected' : ''}
                      aria-pressed={!forceTablet}
                      onClick={() => changeLayout(false)}
                    >
                      <Monitor size={16} />
                      {intl.formatMessage({ id: 'settings.layoutAuto' })}
                    </button>
                    <button
                      type="button"
                      className={forceTablet ? 'is-selected' : ''}
                      aria-pressed={forceTablet}
                      onClick={() => changeLayout(true)}
                    >
                      <Tablet size={16} />
                      {intl.formatMessage({ id: 'settings.layoutTablet' })}
                    </button>
                  </div>
                </section>
              </div>

              <section className="settings-card">
                <div className="settings-card__title">
                  <Languages size={20} />
                  <div>
                    <h2>{intl.formatMessage({ id: 'settings.language' })}</h2>
                    <p>{intl.formatMessage({ id: 'settings.localesNote' })}</p>
                  </div>
                </div>
                <div className="locale-grid">
                  {LOCALES.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      className={cx('locale-option', locale === item.code && 'is-selected')}
                      onClick={() => setLocale(item.code)}
                      lang={item.code}
                    >
                      <span>{item.native}</span>
                      <small>{item.code}</small>
                      {locale === item.code ? <Check size={15} /> : null}
                    </button>
                  ))}
                </div>
              </section>
            </>
          ) : null}

          {activeTab === 'data' ? (
            <>
              <section className="settings-card">
                <div className="settings-card__title">
                  <Database size={20} />
                  <div>
                    <h2>{intl.formatMessage({ id: 'settings.storage' })}</h2>
                    <p>{intl.formatMessage({ id: 'settings.storageCopy' })}</p>
                  </div>
                </div>
                <div className="storage-meter">
                  <HardDrive size={18} />
                  <div>
                    <strong>
                      {estimate
                        ? `${formatBytes(estimate.usage)} / ${formatBytes(estimate.quota)}`
                        : intl.formatMessage({ id: 'common.unknown' })}
                    </strong>
                    <span>
                      {persistent === true
                        ? intl.formatMessage({ id: 'settings.persistGranted' })
                        : persistent === false
                          ? intl.formatMessage({ id: 'settings.persistDenied' })
                          : intl.formatMessage({ id: 'common.localOnly' })}
                    </span>
                  </div>
                  <button type="button" className="button button--outline button--sm" onClick={requestPersistence}>
                    <ShieldCheck size={15} />
                    {intl.formatMessage({ id: 'settings.persist' })}
                  </button>
                </div>
                <div className="settings-actions">
                  <button
                    type="button"
                    className="button button--outline"
                    onClick={downloadBackup}
                    disabled={busyAction !== null}
                  >
                    {busyAction === 'export' ? <LoaderCircle size={17} className="spin" /> : <Download size={17} />}
                    {busyAction === 'export'
                      ? intl.formatMessage({ id: 'common.loading' })
                      : intl.formatMessage({ id: 'settings.export' })}
                  </button>
                  <button
                    type="button"
                    className="button button--outline"
                    onClick={() => restoreRef.current?.click()}
                    disabled={busyAction !== null}
                  >
                    {busyAction === 'restore' ? <LoaderCircle size={17} className="spin" /> : <Upload size={17} />}
                    {busyAction === 'restore'
                      ? intl.formatMessage({ id: 'common.loading' })
                      : intl.formatMessage({ id: 'settings.import' })}
                  </button>
                  <input
                    ref={restoreRef}
                    type="file"
                    accept=".sqlite,.db,application/vnd.sqlite3"
                    hidden
                    disabled={busyAction !== null}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      void restore(file)
                    }}
                  />
                  <button
                    type="button"
                    className="button button--danger-ghost"
                    onClick={reset}
                    disabled={busyAction !== null}
                  >
                    {busyAction === 'reset' ? <LoaderCircle size={17} className="spin" /> : <RotateCcw size={17} />}
                    {busyAction === 'reset'
                      ? intl.formatMessage({ id: 'common.loading' })
                      : intl.formatMessage({ id: 'settings.reset' })}
                  </button>
                </div>
              </section>

              <GoogleDriveBackup />
            </>
          ) : null}

          {activeTab === 'ai' ? (
            <section className="settings-card">
              <div className="settings-card__title settings-card__title--split">
                <div className="settings-card__title">
                  <Sparkles size={20} />
                  <div>
                    <h2>{isEs ? 'Asistente IA (OpenRouter BYOK)' : 'AI Assistant (OpenRouter BYOK)'}</h2>
                    <p>
                      {isEs
                        ? 'Tu token y modelo preferido se guardan solo en este navegador y se comparten con todos los módulos IA.'
                        : 'Your key and preferred model are stored locally in this browser and shared across all AI panels.'}
                    </p>
                  </div>
                </div>
                <span className={cx('settings-status-pill', aiConfigured && 'is-on')}>
                  <span className={cx('settings-status-dot', aiConfigured && 'is-on')} aria-hidden="true" />
                  {aiConfigured ? (isEs ? 'Conectado' : 'Connected') : isEs ? 'Sin API key' : 'No API key'}
                </span>
              </div>
              <AiStatusStrip
                apiKey={apiKey}
                onApiKeyChange={setApiKey}
                model={model}
                onModelChange={setModel}
                alwaysExpanded
              />
            </section>
          ) : null}

          {activeTab === 'about' ? (
            <section className="settings-card settings-card--about">
              <div className="settings-card__title settings-card__title--split">
                <div className="settings-card__title">
                  <Info size={20} />
                  <div>
                    <h2>{intl.formatMessage({ id: 'settings.about' })}</h2>
                    <p>{intl.formatMessage({ id: 'settings.version' })}</p>
                  </div>
                </div>
                <span className="soft-badge">
                  v{__APP_VERSION__} ({__APP_COMMIT__})
                </span>
              </div>
              <div className="about-grid">
                <div>
                  <LockKeyhole size={18} />
                  <h3>{intl.formatMessage({ id: 'settings.privacy' })}</h3>
                  <p>{intl.formatMessage({ id: 'settings.privacyCopy' })}</p>
                </div>
                <div>
                  <Info size={18} />
                  <h3>Rookmark</h3>
                  <p>{intl.formatMessage({ id: 'settings.aboutCopy' })}</p>
                  <a
                    className="text-link"
                    href="https://github.com/raestrada/Rookmark"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {intl.formatMessage({ id: 'settings.source' })} <ExternalLink size={14} />
                  </a>
                </div>
                <div>
                  <Database size={18} />
                  <h3>Stockfish</h3>
                  <p>{intl.formatMessage({ id: 'settings.engineCredit' })}</p>
                  <a
                    className="text-link"
                    href="https://github.com/raestrada/Rookmark/blob/main/THIRD_PARTY_NOTICES.md"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {intl.formatMessage({ id: 'settings.thirdParty' })} <ExternalLink size={14} />
                  </a>
                </div>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}
