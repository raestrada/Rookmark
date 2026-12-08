import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, KeyRound, LoaderCircle, SlidersHorizontal } from 'lucide-react'
import { useLocale } from '../contexts/LocaleContext'
import {
  DEFAULT_OPENROUTER_MODEL,
  OPENROUTER_KEY_STORAGE,
  OPENROUTER_MODEL_STORAGE,
  SUGGESTED_OPENROUTER_MODELS,
  listOpenRouterModels,
  sanitizeApiKey,
  testOpenRouterKey,
  type OpenRouterModel
} from '../lib/openrouter'
import { cx } from '../lib/utils'

const CHANGE_EVENT = 'rookmark:openrouter-change'

function readStoredKey(): string {
  try {
    return localStorage.getItem(OPENROUTER_KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

function readStoredModel(): string {
  try {
    return localStorage.getItem(OPENROUTER_MODEL_STORAGE) ?? DEFAULT_OPENROUTER_MODEL
  } catch {
    return DEFAULT_OPENROUTER_MODEL
  }
}

export function useOpenRouterConfig() {
  const [apiKey, setApiKeyState] = useState<string>(readStoredKey)
  const [model, setModelState] = useState<string>(readStoredModel)

  useEffect(() => {
    const sync = () => {
      setApiKeyState(readStoredKey())
      setModelState(readStoredModel())
    }
    window.addEventListener(CHANGE_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const setApiKey = useCallback((value: string) => {
    const clean = sanitizeApiKey(value)
    setApiKeyState(value)
    try {
      if (clean) localStorage.setItem(OPENROUTER_KEY_STORAGE, clean)
      else localStorage.removeItem(OPENROUTER_KEY_STORAGE)
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])

  const setModel = useCallback((nextModel: string) => {
    setModelState(nextModel)
    try {
      localStorage.setItem(OPENROUTER_MODEL_STORAGE, nextModel)
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])

  const modelLabel = useMemo(
    () => SUGGESTED_OPENROUTER_MODELS.find((m) => m.id === model)?.name ?? model,
    [model]
  )

  return {
    apiKey,
    cleanKey: sanitizeApiKey(apiKey),
    setApiKey,
    model,
    setModel,
    modelLabel
  }
}

interface AiStatusStripProps {
  apiKey: string
  onApiKeyChange: (value: string) => void
  model: string
  onModelChange: (modelId: string) => void
  disabled?: boolean
  alwaysExpanded?: boolean
  forceOpen?: boolean
  onForceOpenChange?: (open: boolean) => void
}

export function AiStatusStrip({
  apiKey,
  onApiKeyChange,
  model,
  onModelChange,
  disabled = false,
  alwaysExpanded = false,
  forceOpen,
  onForceOpenChange
}: AiStatusStripProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')
  const [internalOpen, setInternalOpen] = useState(() => alwaysExpanded || !sanitizeApiKey(apiKey))
  const [models, setModels] = useState<OpenRouterModel[]>(SUGGESTED_OPENROUTER_MODELS)
  const [testing, setTesting] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  const expanded = alwaysExpanded || Boolean(forceOpen) || internalOpen

  useEffect(() => {
    if (!sanitizeApiKey(apiKey)) setInternalOpen(true)
  }, [apiKey])

  useEffect(() => {
    let active = true
    listOpenRouterModels()
      .then((live) => {
        if (!active || !live.length) return
        const favIds = new Set(SUGGESTED_OPENROUTER_MODELS.map((m) => m.id))
        const pinned = SUGGESTED_OPENROUTER_MODELS.map((fav) => live.find((m) => m.id === fav.id) ?? fav).map((m) => ({
          ...m,
          name: `★ ${m.name}`
        }))
        setModels([...pinned, ...live.filter((m) => !favIds.has(m.id))])
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const activeModelName = useMemo(
    () => models.find((m) => m.id === model)?.name?.replace(/^★\s*/, '') ?? model,
    [models, model]
  )

  const hasKey = Boolean(sanitizeApiKey(apiKey))

  const toggleExpanded = () => {
    const next = !expanded
    setInternalOpen(next)
    onForceOpenChange?.(next)
  }

  const handleTest = async () => {
    setTesting(true)
    setStatus(null)
    try {
      const clean = sanitizeApiKey(apiKey)
      onApiKeyChange(clean)
      const res = await testOpenRouterKey(clean)
      if (res.ok) {
        setStatus({
          ok: true,
          text:
            (isEs ? 'Token válido' : 'Valid token') +
            (res.balance !== undefined ? ` · $${res.balance.toFixed(2)}` : '')
        })
        if (!alwaysExpanded) {
          setInternalOpen(false)
          onForceOpenChange?.(false)
        }
      } else {
        setStatus({ ok: false, text: res.error ?? 'Error' })
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="ai-status-strip">
      {!alwaysExpanded ? (
        <div className="ai-status-strip__bar">
          <span className={cx('ai-status-strip__pill', hasKey ? 'is-ready' : 'is-missing')}>
            <KeyRound size={12} />
            <span>
              {hasKey
                ? `${isEs ? 'IA lista' : 'AI ready'} · ${activeModelName}`
                : isEs
                  ? 'Configura tu clave OpenRouter (BYOK)'
                  : 'Configure OpenRouter API key (BYOK)'}
            </span>
          </span>
          <button
            type="button"
            className="button button--ghost button--xs"
            onClick={toggleExpanded}
            disabled={disabled}
            aria-expanded={expanded}
          >
            <SlidersHorizontal size={12} />
            {expanded
              ? isEs
                ? 'Ocultar'
                : 'Hide'
              : isEs
                ? 'Configurar'
                : 'Configure'}
          </button>
        </div>
      ) : null}

      {expanded ? (
        <div className="ai-key-box">
          <div className="ai-key-box__row">
            <label className="field">
              <span>{isEs ? 'Token OpenRouter (solo local)' : 'OpenRouter token (local only)'}</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => onApiKeyChange(event.target.value)}
                placeholder="sk-or-v1-..."
                autoComplete="off"
                disabled={disabled}
              />
            </label>
            <label className="field">
              <span>{isEs ? 'Modelo' : 'Model'}</span>
              <select value={model} onChange={(event) => onModelChange(event.target.value)} disabled={disabled}>
                {models.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button button--outline button--sm"
              onClick={handleTest}
              disabled={disabled || testing || !apiKey.trim()}
            >
              {testing ? <LoaderCircle size={14} className="spin" /> : <CheckCircle2 size={14} />}
              {isEs ? 'Probar y guardar' : 'Test & save'}
            </button>
          </div>
          {status ? (
            <p className={status.ok ? 'ai-key-status is-ok' : 'ai-key-status is-err'}>{status.text}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
