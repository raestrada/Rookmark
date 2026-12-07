import { describe, expect, it } from 'vitest'
import { classifyGameTimeControl, filterGamesByTimeControl } from './timeControl'

function pgn(timeControl?: string): string {
  return `[Event "Test"]${timeControl ? `\n[TimeControl "${timeControl}"]` : ''}\n\n1. e4 e5 1-0`
}

describe('classifyGameTimeControl', () => {
  it('classifies classical Chess-Results controls in minutes', () => {
    expect(classifyGameTimeControl({ pgn: pgn('90+30'), site: 'Talca, Chile' })).toBe('standard')
    expect(classifyGameTimeControl({ pgn: pgn('60+30'), site: 'Talca, Chile' })).toBe('standard')
    expect(classifyGameTimeControl({ pgn: pgn('45+10'), site: 'Talca, Chile' })).toBe('rapid')
  })

  it('classifies controls expressed in seconds', () => {
    expect(classifyGameTimeControl({ pgn: pgn('5400+30') })).toBe('standard')
    expect(classifyGameTimeControl({ pgn: pgn('3600+30') })).toBe('standard')
    expect(classifyGameTimeControl({ pgn: pgn('900+10') })).toBe('rapid')
    expect(classifyGameTimeControl({ pgn: pgn('600+5') })).toBe('rapid')
    expect(classifyGameTimeControl({ pgn: pgn('600+0') })).toBe('blitz')
  })

  it('uses the Lichess user-game unit while treating broadcasts as minutes', () => {
    expect(
      classifyGameTimeControl({
        pgn: pgn('10+5'),
        site: 'https://lichess.org/AbCd1234'
      })
    ).toBe('blitz')
    expect(
      classifyGameTimeControl({
        pgn: pgn('10+5'),
        site: 'https://lichess.org/broadcast/event/round/123'
      })
    ).toBe('rapid')
  })

  it('falls back to event keywords and then standard', () => {
    expect(classifyGameTimeControl({ pgn: pgn(), event: 'Torneo BLITZ 2026' })).toBe('blitz')
    expect(classifyGameTimeControl({ pgn: pgn(), event: 'IRT Rápidas 2026' })).toBe('rapid')
    expect(classifyGameTimeControl({ pgn: pgn(), event: 'Campeonato Nacional' })).toBe('standard')
    expect(classifyGameTimeControl({ pgn: pgn('-') })).toBe('standard')
  })

  it('filters games and treats missing values as standard', () => {
    const games = [
      { id: 'a', timeControl: 'standard' as const },
      { id: 'b', timeControl: 'rapid' as const },
      { id: 'c', timeControl: 'blitz' as const },
      { id: 'd' }
    ]
    expect(filterGamesByTimeControl(games, 'standard').map((g) => g.id)).toEqual(['a', 'd'])
    expect(filterGamesByTimeControl(games, 'all')).toHaveLength(4)
  })
})
