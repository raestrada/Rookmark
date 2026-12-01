import { describe, expect, it } from 'vitest'
import { classifyPlayerArchetype } from './playerArchetype'

describe('classifyPlayerArchetype', () => {
  it('returns null when fewer than 2 games are analyzed', () => {
    expect(
      classifyPlayerArchetype({
        analyzedGames: 1,
        style: { tactical: 75, positional: 75, aggressiveness: 40, prophylaxis: 75, endgame: 80 },
        repertoireWhite: [],
        repertoireBlack: []
      })
    ).toBeNull()
  })

  it('classifies balanced high-level profiles as Universal', () => {
    const res = classifyPlayerArchetype({
      analyzedGames: 159,
      style: { tactical: 79, positional: 76, aggressiveness: 44, prophylaxis: 76, endgame: 83 },
      repertoireWhite: [],
      repertoireBlack: []
    })
    expect(res?.id).toBe('universal')
    expect(res?.confidence).toBe('high')
  })

  it('classifies high-aggressiveness players as Dynamic Attacker', () => {
    const res = classifyPlayerArchetype({
      analyzedGames: 33,
      style: { tactical: 75, positional: 72, aggressiveness: 54, prophylaxis: 71, endgame: 82 },
      repertoireWhite: [],
      repertoireBlack: []
    })
    expect(res?.id).toBe('attacker')
    expect(res!.initiativeAxis).toBeGreaterThan(55)
  })

  it('classifies sharp tactical edge as Sharp Tactician', () => {
    const res = classifyPlayerArchetype({
      analyzedGames: 20,
      style: { tactical: 79, positional: 73, aggressiveness: 41, prophylaxis: 75, endgame: 83 },
      repertoireWhite: [],
      repertoireBlack: []
    })
    expect(res?.id).toBe('tactician')
  })

  it('classifies strong endgame edge as Endgame Technician', () => {
    const res = classifyPlayerArchetype({
      analyzedGames: 13,
      style: { tactical: 70, positional: 67, aggressiveness: 37, prophylaxis: 68, endgame: 81 },
      repertoireWhite: [],
      repertoireBlack: []
    })
    expect(res?.id).toBe('endgame_technician')
  })

  it('classifies solid positional/prophylactic profile as Prophylactic Strategist', () => {
    const res = classifyPlayerArchetype({
      analyzedGames: 18,
      style: { tactical: 66, positional: 71, aggressiveness: 34, prophylaxis: 73, endgame: 72 },
      repertoireWhite: [],
      repertoireBlack: []
    })
    expect(res?.id).toBe('prophylactic')
    expect(res!.initiativeAxis).toBeLessThan(50)
  })
})
