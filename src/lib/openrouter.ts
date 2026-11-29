// Browser-only OpenRouter client (CORS-enabled at https://openrouter.ai/api/v1).
// Adapted from Rumbo Libre's local-first OpenRouter integration.

export const DEFAULT_OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash'
const BASE = 'https://openrouter.ai/api/v1'

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface OpenRouterModel {
  id: string
  name: string
  context: number
}

function toByteString(val: string): string {
  return (val || '').replace(/[^\x00-\xFF]/g, '')
}

export function sanitizeApiKey(key: string): string {
  return (key || '')
    .trim()
    .replace(/^["'`]|["'`]$/g, '')
    .replace(/^\s*Bearer\s+/i, '')
    .replace(/[^\x21-\x7E]/g, '')
    .trim()
}

export async function testOpenRouterKey(
  key: string
): Promise<{ ok: boolean; balance?: number; error?: string }> {
  try {
    const cleanKey = sanitizeApiKey(key)
    if (!cleanKey) return { ok: false, error: 'Ingresa un token de OpenRouter.' }
    if (cleanKey.length < 20) {
      return { ok: false, error: 'El token parece incompleto (debe empezar con sk-or-v1-).' }
    }
    const referer = toByteString(
      typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost'
    )
    const res = await fetch(`${BASE}/credits`, {
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'HTTP-Referer': referer,
        'X-Title': 'Rookmark'
      }
    })
    if (res.status === 401) return { ok: false, error: 'Token inválido o revocado en OpenRouter (401).' }
    if (!res.ok) return { ok: false, error: `OpenRouter HTTP ${res.status}` }
    const json = (await res.json()) as { data?: { total_balance?: number; balance?: number; total_credits?: number; total_usage?: number } }
    const balance =
      json.data?.total_balance ??
      json.data?.balance ??
      (json.data?.total_credits !== undefined && json.data?.total_usage !== undefined
        ? Math.max(0, json.data.total_credits - json.data.total_usage)
        : undefined)
    return { ok: true, balance }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

export async function listOpenRouterModels(): Promise<OpenRouterModel[]> {
  const res = await fetch(`${BASE}/models`)
  if (!res.ok) throw new Error(`No se pudieron listar modelos (${res.status})`)
  const json = (await res.json()) as { data?: Array<Record<string, unknown>> }
  return (json.data || [])
    .map((m) => ({
      id: String(m.id),
      name: String(m.name || m.id),
      context: Number(m.context_length || 0)
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

interface StreamChatOptions {
  key: string
  model: string
  messages: OpenRouterMessage[]
  temperature?: number
  maxTokens?: number
  onDelta?: (chunk: string) => void
  signal?: AbortSignal
}

export async function streamOpenRouterChat(opts: StreamChatOptions): Promise<string> {
  const cleanKey = sanitizeApiKey(opts.key)
  if (!cleanKey) {
    throw new Error('Falta configurar el token de OpenRouter.')
  }
  const referer = toByteString(
    typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost'
  )

  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': referer,
      'X-Title': 'Rookmark'
    },
    body: JSON.stringify({
      model: opts.model || DEFAULT_OPENROUTER_MODEL,
      messages: opts.messages,
      stream: true,
      temperature: opts.temperature ?? 0.65,
      max_tokens: opts.maxTokens ?? 12000
    }),
    signal: opts.signal
  })

  if (!res.ok || !res.body) {
    if (res.status === 401) {
      throw new Error('OpenRouter rechazó el token (401: inválido o revocado).')
    }
    const text = await res.text().catch(() => '')
    let msg = `OpenRouter ${res.status}`
    try {
      msg += ': ' + (JSON.parse(text).error?.message || text.slice(0, 200))
    } catch {
      msg += ': ' + text.slice(0, 200)
    }
    throw new Error(msg)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') continue
      try {
        const parsed = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: string } }>
        }
        const delta = parsed.choices?.[0]?.delta?.content
        if (delta) {
          content += delta
          opts.onDelta?.(delta)
        }
      } catch {
        // Ignore partial SSE JSON chunks
      }
    }
  }

  return content
}
