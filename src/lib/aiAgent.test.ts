import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RookmarkDatabase } from '../db/database'
import type { AssistantToolLogEntry } from './assistantTools'

const executeAssistantToolCall = vi.fn()
const getSharedAssistantStockfish = vi.fn(() => ({}) as never)

vi.mock('./assistantTools', () => ({
  ASSISTANT_TOOLS: [
    {
      type: 'function',
      function: { name: 'run_sql', description: 'test', parameters: { type: 'object', properties: {} } }
    }
  ],
  executeAssistantToolCall: (...args: unknown[]) => executeAssistantToolCall(...args),
  getSharedAssistantStockfish: () => getSharedAssistantStockfish()
}))

import { buildAssistantToolPolicy, runAiAgentTurn, toolStatusLabel } from './aiAgent'

const originalFetch = globalThis.fetch

function sseResponse(events: Array<Record<string, unknown>>): Response {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n'
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  })
}

function contentChunk(text: string) {
  return { choices: [{ delta: { content: text } }] }
}

function toolCallChunk(index: number, id: string, name: string, args: string) {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        delta: {
          tool_calls: [{ index, id, type: 'function', function: { name, arguments: args } }]
        }
      }
    ]
  }
}

describe('runAiAgentTurn', () => {
  beforeEach(() => {
    executeAssistantToolCall.mockReset()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('executes tool calls and returns the streamed final report', async () => {
    const log: AssistantToolLogEntry = {
      toolName: 'run_sql',
      sql: 'SELECT 1',
      rowCount: 1,
      truncated: false
    }
    executeAssistantToolCall.mockResolvedValue({ payload: { rows: [{ one: 1 }] }, log })

    const responses = [
      sseResponse([
        toolCallChunk(0, 'call_1', 'run_', '{"sql":"SELECT '),
        toolCallChunk(0, 'call_1', 'sql', '1"}'),
        { choices: [{ finish_reason: 'tool_calls', delta: {} }] }
      ]),
      sseResponse([
        contentChunk('<h3>Informe</h3><p>Datos reales</p>'),
        contentChunk('<suggestions>["Uno", "Dos"]</suggestions>')
      ])
    ]
    globalThis.fetch = vi.fn(async () => responses.shift() as Response) as typeof fetch

    const deltas: string[] = []
    let resets = 0
    const statuses: string[] = []
    const events: Array<{ step: number }> = []

    const result = await runAiAgentTurn({
      apiKey: 'sk-or-v1-test',
      model: 'test/model',
      db: {} as RookmarkDatabase,
      isEs: true,
      systemPrompt: 'system',
      question: 'analiza',
      onDelta: (chunk) => deltas.push(chunk),
      onReset: () => {
        resets += 1
      },
      onStatus: (status) => statuses.push(status),
      onTool: (event) => events.push({ step: event.step })
    })

    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    expect(executeAssistantToolCall).toHaveBeenCalledWith(
      'run_sql',
      '{"sql":"SELECT 1"}',
      expect.objectContaining({ isEs: true })
    )
    expect(result.html).toContain('Informe')
    expect(result.html).toContain('Datos reales')
    expect(result.suggestions).toEqual(['Uno', 'Dos'])
    expect(result.logs).toHaveLength(1)
    expect(resets).toBe(1)
    expect(events).toEqual([{ step: 0 }])
    expect(statuses[0]).toContain('Consultando la base')
    expect(deltas.join('')).toContain('Informe')
  })

  it('retries once when the model answers without calling any tool', async () => {
    const responses = [sseResponse([contentChunk('<p>Sin datos</p>')]), sseResponse([contentChunk('<p>Con datos</p>')])]
    globalThis.fetch = vi.fn(async () => responses.shift() as Response) as typeof fetch

    const result = await runAiAgentTurn({
      apiKey: 'sk-or-v1-test',
      model: 'test/model',
      db: {} as RookmarkDatabase,
      isEs: false,
      systemPrompt: 'system',
      question: 'report',
      onReset: () => undefined
    })

    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    expect(result.html).toContain('Con datos')
    expect(executeAssistantToolCall).not.toHaveBeenCalled()
  })

  it('reports localised status labels for each tool', () => {
    expect(toolStatusLabel('inspect_game', true)).toContain('partida')
    expect(toolStatusLabel('inspect_game', false)).toContain('game')
    expect(toolStatusLabel('mystery', true)).toContain('Consultando')
  })

  it('appends the mandatory tool policy, dual-engine methodology, and schema to every prompt', () => {
    const es = buildAssistantToolPolicy(true)
    const en = buildAssistantToolPolicy(false)
    expect(es).toContain('USO OBLIGATORIO')
    expect(es).toContain('v_followed_players')
    expect(es).toContain('Trim85')
    expect(es).toContain('Maia-3')
    expect(es).toContain('saturatedTop')
    expect(es).toContain('V_prac^sym')
    expect(es).toContain('Kalman')
    expect(en).toContain('MANDATORY')
    expect(en).toContain('v_game_metrics')
    expect(en).toContain('Trim85')
    expect(en).toContain('Maia-3')
    expect(en).toContain('saturatedTop')
    expect(en).toContain('V_prac^sym')
    expect(en).toContain('Kalman')
  })
})
