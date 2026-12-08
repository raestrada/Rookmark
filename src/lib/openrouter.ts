// Browser-only OpenRouter client (CORS-enabled at https://openrouter.ai/api/v1).
// Adapted from Rumbo Libre's local-first OpenRouter integration.

export const DEFAULT_OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash'
export const OPENROUTER_KEY_STORAGE = 'rookmark.openrouter.key'
export const OPENROUTER_MODEL_STORAGE = 'rookmark.openrouter.model'

export const SUGGESTED_OPENROUTER_MODELS: Array<{ id: string; name: string; context: number }> = [
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek v4.1 Flash (Recomendado)', context: 128000 },
  { id: 'deepseek/deepseek-v4.1-pro', name: 'DeepSeek v4.1 Pro', context: 128000 },
  { id: 'moonshotai/kimi-k2.5', name: 'Kimi K2.5 (Moonshot)', context: 256000 },
  { id: 'z-ai/glm-5', name: 'GLM-5 (Z.ai)', context: 128000 },
  { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', context: 1000000 }
]

const BASE = 'https://openrouter.ai/api/v1'

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface OpenRouterToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface OpenRouterToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface OpenRouterAgentMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: OpenRouterToolCall[]
  tool_call_id?: string
  name?: string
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

  const processLine = (rawLine: string) => {
    const line = rawLine.trim()
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    let parsed: {
      error?: { message?: string }
      choices?: Array<{ delta?: { content?: string } }>
    }
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    if (parsed.error?.message) {
      throw new Error(`OpenRouter: ${parsed.error.message}`)
    }
    const delta = parsed.choices?.[0]?.delta?.content
    if (delta) {
      content += delta
      opts.onDelta?.(delta)
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        break
      }
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) processLine(rawLine)
    }
    if (buffer.trim()) {
      for (const rawLine of buffer.split('\n')) processLine(rawLine)
    }
  } finally {
    reader.releaseLock()
  }

  return content
}

export interface StreamToolTurnOptions {
  key: string
  model: string
  messages: OpenRouterAgentMessage[]
  tools?: OpenRouterToolDefinition[]
  toolChoice?: 'auto' | 'none' | 'required'
  temperature?: number
  maxTokens?: number
  onDelta?: (chunk: string) => void
  signal?: AbortSignal
}

/**
 * Streams a chat turn that may also request tool calls. Content deltas are
 * forwarded to `onDelta`, while tool call fragments are accumulated by index
 * so the agent loop can execute them afterwards.
 */
export async function streamOpenRouterToolTurn(opts: StreamToolTurnOptions): Promise<{
  content: string
  toolCalls: OpenRouterToolCall[]
  finishReason?: string
}> {
  const cleanKey = sanitizeApiKey(opts.key)
  if (!cleanKey) {
    throw new Error('Falta configurar el token de OpenRouter.')
  }
  const referer = toByteString(
    typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost'
  )

  const body: Record<string, unknown> = {
    model: opts.model || DEFAULT_OPENROUTER_MODEL,
    messages: opts.messages,
    stream: true,
    temperature: opts.temperature ?? 0.55,
    max_tokens: opts.maxTokens ?? 12000
  }
  if (opts.tools && opts.tools.length > 0) {
    body.tools = opts.tools
    body.tool_choice = opts.toolChoice ?? 'auto'
  }

  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': referer,
      'X-Title': 'Rookmark'
    },
    body: JSON.stringify(body),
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
  let reasoning = ''
  let finishReason: string | undefined
  const toolCallsByIndex = new Map<number, OpenRouterToolCall>()

  const processLine = (rawLine: string) => {
    const line = rawLine.trim()
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    let parsed: {
      error?: { message?: string }
      choices?: Array<{
        finish_reason?: string
        delta?: {
          content?: string
          reasoning?: string
          reasoning_content?: string
          tool_calls?: Array<{
            index?: number
            id?: string
            type?: string
            function?: { name?: string; arguments?: string }
          }>
        }
      }>
    }
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    if (parsed.error?.message) {
      throw new Error(`OpenRouter: ${parsed.error.message}`)
    }
    const choice = parsed.choices?.[0]
    if (choice?.finish_reason) finishReason = choice.finish_reason
    const delta = choice?.delta
    if (delta?.content) {
      content += delta.content
      opts.onDelta?.(delta.content)
    }
    if (delta?.reasoning) reasoning += delta.reasoning
    if (delta?.reasoning_content) reasoning += delta.reasoning_content

    if (Array.isArray(delta?.tool_calls)) {
      for (const fragment of delta.tool_calls) {
        const index = typeof fragment.index === 'number' ? fragment.index : 0
        const current =
          toolCallsByIndex.get(index) ??
          ({
            id: fragment.id || `call_${index}`,
            type: 'function',
            function: { name: '', arguments: '' }
          } satisfies OpenRouterToolCall)
        if (fragment.id) current.id = fragment.id
        if (fragment.function?.name) {
          const incoming = fragment.function.name
          if (!current.function.name) current.function.name = incoming
          else if (!current.function.name.endsWith(incoming)) current.function.name += incoming
        }
        if (fragment.function?.arguments) current.function.arguments += fragment.function.arguments
        toolCallsByIndex.set(index, current)
      }
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        break
      }
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) processLine(rawLine)
    }
    if (buffer.trim()) {
      for (const rawLine of buffer.split('\n')) processLine(rawLine)
    }
  } finally {
    reader.releaseLock()
  }

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, call]) => call)
    .filter((call) => call.function.name.trim().length > 0)

  if (!content.trim() && toolCalls.length === 0 && reasoning.trim()) {
    content = reasoning
  }

  return { content, toolCalls, finishReason }
}

export async function runOpenRouterToolTurn(opts: {
  key: string
  model: string
  messages: OpenRouterAgentMessage[]
  tools?: OpenRouterToolDefinition[]
  toolChoice?: 'auto' | 'none'
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}): Promise<{ content: string; toolCalls: OpenRouterToolCall[]; finishReason?: string }> {
  const cleanKey = sanitizeApiKey(opts.key)
  if (!cleanKey) {
    throw new Error('Falta configurar el token de OpenRouter.')
  }
  const referer = toByteString(
    typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost'
  )

  const body: Record<string, unknown> = {
    model: opts.model || DEFAULT_OPENROUTER_MODEL,
    messages: opts.messages,
    stream: false,
    temperature: opts.temperature ?? 0.4,
    max_tokens: opts.maxTokens ?? 10000
  }
  if (opts.tools && opts.tools.length > 0) {
    body.tools = opts.tools
    body.tool_choice = opts.toolChoice ?? 'auto'
  }

  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': referer,
      'X-Title': 'Rookmark'
    },
    body: JSON.stringify(body),
    signal: opts.signal
  })

  if (!res.ok) {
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

  const json = (await res.json()) as {
    error?: { message?: string }
    choices?: Array<{
      finish_reason?: string
      error?: { message?: string }
      message?: {
        content?: string | Array<{ type?: string; text?: string }> | null
        reasoning?: string | null
        reasoning_content?: string | null
        tool_calls?: OpenRouterToolCall[]
      }
    }>
  }

  if (json.error?.message) {
    throw new Error(`OpenRouter: ${json.error.message}`)
  }

  const choice = json.choices?.[0]
  if (choice?.error?.message) {
    throw new Error(`OpenRouter: ${choice.error.message}`)
  }

  const message = choice?.message
  const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : []
  let contentText = ''
  if (typeof message?.content === 'string') {
    contentText = message.content
  } else if (Array.isArray(message?.content)) {
    contentText = message.content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
  }
  if (!contentText.trim() && toolCalls.length === 0) {
    const reasoningFallback = message?.reasoning ?? message?.reasoning_content
    if (typeof reasoningFallback === 'string' && reasoningFallback.trim()) {
      contentText = reasoningFallback
    }
  }

  return {
    content: contentText,
    toolCalls,
    finishReason: choice?.finish_reason
  }
}
