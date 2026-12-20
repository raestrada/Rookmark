import { describe, expect, it } from 'vitest'
import {
  buildPlayerCoachingProfile,
  computeGameQualityScore,
  detectGameAnomaly,
  estimateEloFromAcpl,
  MAX_VALID_GAME_PLIES,
  MIN_VALID_GAME_PLIES
} from './playerProfile'
import type { FullGameAnalysis } from './analysis'
import type { FollowedPlayer, Game, MoveAnalysis } from '../types'

function makePlayer(name = 'Ling Gomez, Keiko Kim'): FollowedPlayer {
  return {
    id: 'p-1',
    fideId: '3657248',
    name,
    normalizedName: name.toLowerCase(),
    federation: 'ECU',
    title: null,
    sex: 'F',
    birthYear: 2007,
    club: null,
    note: null,
    followedAt: '2026-01-01T00:00:00Z',
    tournamentsCount: 10,
    averageScore: null,
    averageScorePercent: null,
    latestTournament: null
  }
}

function makeGame(id: string, white: string, black: string, result = '1-0'): Game {
  return {
    id,
    tournamentId: null,
    white,
    black,
    event: 'Test Event',
    site: 'Test',
    date: '2026.05.01',
    round: '1',
    result,
    pgn: `[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n1. e4 e5 2. Nf3 Nc6 ${result}`,
    source: 'pgn',
    lichessId: null,
    lichessUrl: null,
    importedAt: '2026-05-01T00:00:00Z'
  }
}

function makeDummyMoves(count: number): MoveAnalysis[] {
  return Array.from({ length: count }, (_, idx) => ({
    ply: idx + 1,
    moveNumber: Math.floor(idx / 2) + 1,
    san: idx % 2 === 0 ? 'e4' : 'e5',
    uci: idx % 2 === 0 ? 'e2e4' : 'e7e5',
    color: idx % 2 === 0 ? 'w' : 'b',
    fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    scoreBeforeWhite: 20,
    scoreAfterWhite: 20,
    bestMoveUci: null,
    bestMoveSan: null,
    centipawnLoss: 10,
    winPercentDrop: 0,
    classification: 'good'
  }))
}

function makeAnalysis(plies: number, whiteAcpl: number, whiteAcc: number, whiteBlunders: number): FullGameAnalysis {
  return {
    moves: makeDummyMoves(plies),
    whiteAccuracy: whiteAcc,
    blackAccuracy: 70,
    whiteAcpl,
    blackAcpl: 150,
    whiteBlunders,
    blackBlunders: 1,
    whiteMistakes: 2,
    blackMistakes: 2,
    whiteInaccuracies: 2,
    blackInaccuracies: 2,
    keyMoment: null,
    depth: 12,
    styleVersion: 2,
    reachedPhase: 'endgame',
    phaseStats: {
      white: {
        opening: { moves: 10, accuracy: whiteAcc, acpl: whiteAcpl, blunders: 0, mistakes: 0 },
        middlegame: { moves: 20, accuracy: whiteAcc, acpl: whiteAcpl, blunders: whiteBlunders, mistakes: 1 },
        endgame: { moves: 10, accuracy: whiteAcc, acpl: whiteAcpl, blunders: 0, mistakes: 1 }
      },
      black: {
        opening: { moves: 10, accuracy: 70, acpl: 150, blunders: 0, mistakes: 0 },
        middlegame: { moves: 20, accuracy: 70, acpl: 150, blunders: 1, mistakes: 1 },
        endgame: { moves: 10, accuracy: 70, acpl: 150, blunders: 0, mistakes: 1 }
      }
    },
    style: {
      white: {
        tacticalScore: 70,
        positionalScore: 65,
        aggressiveness: 60,
        prophylaxisScore: 55,
        endgameScore: 60,
        brilliantMoves: 0,
        prophylacticMoves: 1,
        tacticalOpportunities: 4,
        sacrifices: 0
      },
      black: {
        tacticalScore: 60,
        positionalScore: 60,
        aggressiveness: 50,
        prophylaxisScore: 50,
        endgameScore: 50,
        brilliantMoves: 0,
        prophylacticMoves: 0,
        tacticalOpportunities: 2,
        sacrifices: 0
      }
    }
  }
}

describe('estimateEloFromAcpl', () => {
  it('aligns calibrated Stockfish 19 NNUE FIDE ranges from U10 to GM', () => {
    // U10 1400-1560 range (SF19 NNUE ACPL ~52-65)
    expect(estimateEloFromAcpl(65)).toBeGreaterThanOrEqual(1390)
    expect(estimateEloFromAcpl(65)).toBeLessThanOrEqual(1470)
    expect(estimateEloFromAcpl(53)).toBeGreaterThanOrEqual(1500)
    expect(estimateEloFromAcpl(53)).toBeLessThanOrEqual(1570)

    // Strong junior / 1700-1880 range (SF19 NNUE ACPL ~30-42)
    expect(estimateEloFromAcpl(40)).toBeGreaterThanOrEqual(1670)
    expect(estimateEloFromAcpl(40)).toBeLessThanOrEqual(1750)
    expect(estimateEloFromAcpl(31)).toBeGreaterThanOrEqual(1800)
    expect(estimateEloFromAcpl(31)).toBeLessThanOrEqual(1880)

    // Master / GM range (SF19 NNUE ACPL ~10-22)
    expect(estimateEloFromAcpl(22)).toBeGreaterThanOrEqual(2000)
    expect(estimateEloFromAcpl(10)).toBeGreaterThanOrEqual(2450)
    expect(estimateEloFromAcpl(6)).toBe(2770)
    expect(estimateEloFromAcpl(900)).toBe(700)
  })
})

describe('detectGameAnomaly', () => {
  it('flags too_short (< 8 plies) and too_long (> 250 plies) games', () => {
    expect(detectGameAnomaly(6)).toBe('too_short')
    expect(detectGameAnomaly(MIN_VALID_GAME_PLIES - 1)).toBe('too_short')
    expect(detectGameAnomaly(MIN_VALID_GAME_PLIES)).toBeNull()
    expect(detectGameAnomaly(80)).toBeNull()
    expect(detectGameAnomaly(MAX_VALID_GAME_PLIES)).toBeNull()
    expect(detectGameAnomaly(MAX_VALID_GAME_PLIES + 1)).toBe('too_long')
    expect(detectGameAnomaly(599)).toBe('too_long')
    expect(detectGameAnomaly(null)).toBeNull()
  })
})

describe('buildPlayerCoachingProfile anomaly exclusion', () => {
  it('excludes corrupted long DGT loops and short forfeit stubs from engine averages', () => {
    const player = makePlayer()
    const gNormal = makeGame('g1', player.name, 'Rival One', '1-0')
    const gDgtLoop = makeGame('g2', player.name, 'Garces Paredes, Marina', '1/2-1/2')
    const gShort = makeGame('g3', player.name, 'Rival Short', '1-0')

    const analyses = new Map([
      ['g1', { depth: 12, analyzedAt: '2026-05-01', analysis: makeAnalysis(80, 140, 75, 2) }],
      ['g2', { depth: 12, analyzedAt: '2026-05-01', analysis: makeAnalysis(599, 278, 63.9, 66) }],
      ['g3', { depth: 12, analyzedAt: '2026-05-01', analysis: makeAnalysis(6, 5, 99, 0) }]
    ])

    const profile = buildPlayerCoachingProfile(player, [gNormal, gDgtLoop, gShort], analyses)

    expect(profile.totalGames).toBe(3)
    expect(profile.analyzedGames).toBe(1)
    expect(profile.excludedAnomalousGames).toBe(2)
    expect(profile.pendingGames).toBe(0)

    // Averages must reflect ONLY gNormal (acpl 140, acc 75, blunders 2)
    expect(profile.overall.avgAcpl).toBe(140)
    expect(profile.overall.avgAccuracy).toBe(75)
    expect(profile.totalBlunders).toBe(2)
    expect(profile.estimatedElo).toBe(estimateEloFromAcpl(140))

    // All 3 games remain visible in profile.games with anomaly flags
    expect(profile.games).toHaveLength(3)
    expect(profile.games.find((g) => g.game.id === 'g1')?.anomaly).toBeNull()
    expect(profile.games.find((g) => g.game.id === 'g2')?.anomaly).toBe('too_long')
    expect(profile.games.find((g) => g.game.id === 'g2')?.plies).toBe(599)
    expect(profile.games.find((g) => g.game.id === 'g3')?.anomaly).toBe('too_short')
    expect(profile.games.find((g) => g.game.id === 'g3')?.plies).toBe(6)
  })
})

describe('computeGameQualityScore', () => {
  it('ranks genuine high-accuracy wins with brilliancies above losses, short stubs, and unanalyzed games', () => {
    const brilliantWin = computeGameQualityScore({
      analyzed: true,
      accuracy: 88,
      acpl: 35,
      blunders: 0,
      mistakes: 1,
      brilliantMoves: 2,
      outcome: 'win',
      plies: 64,
      anomaly: null
    })
    const solidWin = computeGameQualityScore({
      analyzed: true,
      accuracy: 82,
      acpl: 60,
      blunders: 0,
      mistakes: 2,
      brilliantMoves: 0,
      outcome: 'win',
      plies: 52,
      anomaly: null
    })
    const cleanLoss = computeGameQualityScore({
      analyzed: true,
      accuracy: 82,
      acpl: 60,
      blunders: 1,
      mistakes: 2,
      brilliantMoves: 0,
      outcome: 'loss',
      plies: 70,
      anomaly: null
    })
    const shortForfeit = computeGameQualityScore({
      analyzed: true,
      accuracy: 99,
      acpl: 5,
      blunders: 0,
      mistakes: 0,
      brilliantMoves: 0,
      outcome: 'win',
      plies: 6,
      anomaly: 'too_short'
    })
    const unanalyzed = computeGameQualityScore({
      analyzed: false,
      accuracy: null,
      acpl: null,
      outcome: 'win'
    })

    expect(brilliantWin).toBeGreaterThan(solidWin)
    expect(solidWin).toBeGreaterThan(cleanLoss)
    expect(cleanLoss).toBeGreaterThan(shortForfeit)
    expect(shortForfeit).toBeGreaterThan(unanalyzed)
  })
})

describe('buildPlayerCoachingProfile time windows and evolution', () => {
  it('defaults to recency-weighted metrics while keeping exact counts and supporting 6m/1y/all windows', () => {
    const player = makePlayer()
    const refMs = Date.UTC(2026, 6, 1)

    const old1 = { ...makeGame('old1', player.name, 'Rival A', '0-1'), date: '2024.06.01' }
    const old2 = { ...makeGame('old2', player.name, 'Rival B', '0-1'), date: '2024.08.01' }
    const mid1 = { ...makeGame('mid1', player.name, 'Rival C', '1-0'), date: '2025.10.01' }
    const rec1 = { ...makeGame('rec1', player.name, 'Rival D', '1-0'), date: '2026.05.15' }
    const rec2 = { ...makeGame('rec2', player.name, 'Rival E', '1-0'), date: '2026.06.15' }

    const makeEnriched = (plies: number, whiteAcpl: number, whiteAcc: number, whiteBlunders: number): FullGameAnalysis => ({
      ...makeAnalysis(plies, whiteAcpl, whiteAcc, whiteBlunders),
      opening: null
    })

    const analyses = new Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>([
      ['old1', { depth: 12, analyzedAt: '2024-06-02', analysis: makeEnriched(60, 90, 62, 3) }],
      ['old2', { depth: 12, analyzedAt: '2024-08-02', analysis: makeEnriched(60, 86, 64, 2) }],
      ['mid1', { depth: 12, analyzedAt: '2025-10-02', analysis: makeEnriched(60, 50, 78, 1) }],
      ['rec1', { depth: 12, analyzedAt: '2026-05-16', analysis: makeEnriched(60, 28, 89, 0) }],
      ['rec2', { depth: 12, analyzedAt: '2026-06-16', analysis: makeEnriched(60, 26, 91, 0) }]
    ])

    const games = [old1, old2, mid1, rec1, rec2]
    const weighted = buildPlayerCoachingProfile(player, games, analyses, { referenceDateMs: refMs })
    const allTime = buildPlayerCoachingProfile(player, games, analyses, { referenceDateMs: refMs, window: 'all' })
    const last6m = buildPlayerCoachingProfile(player, games, analyses, { referenceDateMs: refMs, window: '6m' })
    const last1y = buildPlayerCoachingProfile(player, games, analyses, { referenceDateMs: refMs, window: '1y' })

    // Weighted mode reflects recent improvement while keeping discrete counts across all 5 games
    expect(weighted.timeWindow).toBe('weighted')
    expect(weighted.analyzedGames).toBe(5)
    expect(weighted.overall.wins).toBe(3)
    expect(weighted.overall.losses).toBe(2)
    expect(weighted.overall.avgAccuracy!).toBeGreaterThan(allTime.overall.avgAccuracy!)
    expect(weighted.overall.avgAcpl!).toBeLessThan(allTime.overall.avgAcpl!)
    expect(weighted.phases.endgame.avgAccuracy!).toBeGreaterThan(allTime.phases.endgame.avgAccuracy!)

    // Hard windows filter games cleanly
    expect(last6m.analyzedGames).toBe(2)
    expect(last6m.overall.wins).toBe(2)
    expect(last6m.overall.losses).toBe(0)
    expect(last6m.overall.avgAccuracy).toBe(90)
    expect(last6m.unfilteredTotalGames).toBe(5)

    expect(last1y.analyzedGames).toBe(3)

    // Evolution detects positive accuracy gain and negative ACPL drop
    expect(weighted.evolution).not.toBeNull()
    expect(weighted.evolution!.accuracyDelta!).toBeGreaterThan(10)
    expect(weighted.evolution!.acplDelta!).toBeLessThan(-20)
    expect(weighted.evolution!.phases.opening!).toBeGreaterThan(10)
  })

  it('aggregates competitive process and humanLens summaries in buildPlayerCoachingProfile', () => {
    const player = makePlayer()
    const g1 = makeGame('h1', player.name, 'Rival X', '0-1')
    const base = makeAnalysis(40, 62, 74, 1)
    const moves = base.moves.map((m) =>
      m.ply === 11
        ? { ...m, scoreBeforeWhite: 220, scoreAfterWhite: -300, centipawnLoss: 520, winPercentDrop: 38, classification: 'blunder' as const, phase: 'middlegame' as const }
        : { ...m, scoreBeforeWhite: 180, scoreAfterWhite: 180, centipawnLoss: 8, winPercentDrop: 0.4, classification: 'good' as const, phase: 'middlegame' as const }
    )
    const enriched: FullGameAnalysis = {
      ...base,
      moves,
      opening: null,
      humanLens: {
        version: 1,
        analyzedAt: '2026-12-20T00:00:00Z',
        eloGrid: [800, 1200, 1600, 2000, 2450],
        white: {
          evaluatedMoves: 16,
          maiaBlitzElo: 1630,
          maiaCeilingBlitzElo: 1920,
          otbEquivalentElo: 1390,
          otbCeilingElo: 1610,
          saturatedTop: false,
          logLikelihoodSum: [-26, -24, -22, -23, -25],
          ceilingLogLikelihoodSum: [-22, -20, -18, -17, -18],
          ceilingMoves: 13,
          match1600Pct: 50,
          matureMoves: 2,
          creativeMoves: 1,
          venomMoves: 1
        },
        black: {
          evaluatedMoves: 16,
          maiaBlitzElo: 1500,
          maiaCeilingBlitzElo: 1550,
          otbEquivalentElo: 1290,
          otbCeilingElo: 1330,
          saturatedTop: false,
          logLikelihoodSum: [-28, -26, -25, -26, -29],
          ceilingLogLikelihoodSum: [-24, -22, -21, -22, -24],
          ceilingMoves: 13,
          match1600Pct: 44,
          matureMoves: 0,
          creativeMoves: 0,
          venomMoves: 0
        },
        moves: [
          {
            ply: 16,
            moveNumber: 8,
            color: 'w',
            san: 'f3',
            uci: 'f2f3',
            probAt1200: 0.03,
            probAt1600: 0.09,
            probAt2450: 0.24,
            maturityRatio: 8,
            humanWinPctAfter: 62,
            sfWinPctAfter: 46,
            practicalVenom: 16,
            tags: ['mature', 'creative', 'venom']
          }
        ]
      }
    }

    const analyses = new Map([['h1', { depth: 12, analyzedAt: '2026-12-20T00:00:00Z', analysis: enriched }]])
    const profile = buildPlayerCoachingProfile(player, [g1], analyses, { window: 'all' })

    expect(profile.process.advantagedGames).toBe(1)
    expect(profile.process.advantageRate).toBe(100)
    expect(profile.process.letSlipGames).toBe(1)
    expect(profile.process.blunderAnatomy.byContext.winning).toBe(1)
    expect(profile.process.blunderTaxCp).toBeGreaterThan(20)
    expect(profile.humanLens).not.toBeNull()
    expect(profile.humanLens!.auditedGames).toBe(1)
    expect(profile.humanLens!.matureMoves).toBe(2)
    expect(profile.humanLens!.creativeMoves).toBe(1)
    expect(profile.humanLens!.venomMoves).toBe(1)
    expect(profile.humanLens!.featuredMoves[0].san).toBe('f3')
    expect(profile.humanLens!.otbCeilingElo!).toBeGreaterThan(profile.humanLens!.otbEquivalentElo!)
  })
})
