import { describe, expect, it } from 'vitest'
import type { FollowedPlayer, Game } from '../types'
import type { FullGameAnalysis } from './analysis'
import { buildPlayerCoachingProfile } from './playerProfile'
import {
  computeRecommendedCloneElo,
  detectPlayerWeaknesses,
  findBestTrainingGames,
  searchTrainingTopics,
  weaknessMatchesQuery
} from './weaknessTrainer'

function makePlayer(id: string, name: string): FollowedPlayer {
  return {
    id,
    name,
    normalizedName: name.toLowerCase(),
    fideId: null,
    federation: 'CHI',
    title: null,
    sex: null,
    birthYear: null,
    club: null,
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
    note: null,
    followedAt: '2026-12-01',
    tournamentsCount: 0,
    averageScore: null,
    averageScorePercent: null,
    latestTournament: null
  } as FollowedPlayer
}

function makeGame(params: {
  id: string
  white: string
  black: string
  whiteElo?: number
  blackElo?: number
  eco?: string
  opening?: string
  result: string
  movesPgn: string
}): Game {
  const headers = [
    `[Event "Club Test"]`,
    `[White "${params.white}"]`,
    `[Black "${params.black}"]`,
    `[Result "${params.result}"]`,
    params.whiteElo ? `[WhiteElo "${params.whiteElo}"]` : '',
    params.blackElo ? `[BlackElo "${params.blackElo}"]` : '',
    params.eco ? `[ECO "${params.eco}"]` : '',
    params.opening ? `[Opening "${params.opening}"]` : ''
  ]
    .filter(Boolean)
    .join('\n')
  return {
    id: params.id,
    tournamentId: null,
    white: params.white,
    black: params.black,
    event: 'Club Test',
    site: null,
    date: '2026-12-10',
    result: params.result,
    round: '1',
    pgn: `${headers}\n\n${params.movesPgn}`,
    source: 'pgn',
    lichessId: null,
    lichessUrl: null,
    importedAt: '2026-12-10',
    timeControl: 'rapid'
  }
}

function makeAnalysis(moves: FullGameAnalysis['moves']): {
  depth: number
  analyzedAt: string
  analysis: FullGameAnalysis
} {
  return {
    depth: 12,
    analyzedAt: '2026-12-10',
    analysis: {
      moves,
      whiteAccuracy: 78,
      blackAccuracy: 74,
      whiteAcpl: 42,
      blackAcpl: 55,
      whiteBlunders: 0,
      blackBlunders: 0,
      whiteMistakes: 1,
      blackMistakes: 1,
      whiteInaccuracies: 0,
      blackInaccuracies: 0,
      keyMoment: moves[0] ?? null,
      depth: 12
    }
  }
}

const FRENCH_MOVES =
  '1. e4 e6 2. d4 d5 3. Nc3 Bb4 4. e5 c5 5. a3 Bxc3+ 6. bxc3 Ne7 7. Qg4 O-O 8. Bd3 Nbc6 9. Qh5 Ng6 10. Nf3 Qc7 11. O-O c4 12. Be2 f6 13. exf6 gxf6 14. Nh4 Qf7 15. Bh6 Re8 16. Rae1 Bd7 17. f4 Nxh4 18. Qxh4 Kh8 0-1'

const CARO_MOVES =
  '1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5 5. Ng3 Bg6 6. h4 h6 7. Nf3 Nd7 8. h5 Bh7 9. Bd3 Bxd3 10. Qxd3 e6 11. Bf4 Qa5+ 12. Bd2 Bb4 13. c3 Be7 14. c4 Qc7 15. O-O-O Ngf6 16. Kb1 O-O 1-0'

describe('weaknessTrainer', () => {
  it('computes learning-zone clone Elo appropriately for low-score and normal weaknesses', () => {
    const low = computeRecommendedCloneElo({ playerElo: 1400, opponentElo: 1900, weaknessScorePercent: 20 })
    expect(low.learningElo).toBe(1350)
    expect(low.challengeElo).toBe(1575)
    expect(low.actualOpponentElo).toBe(1900)
    expect(low.recommendedPreset).toBe('learning')

    const normal = computeRecommendedCloneElo({ playerElo: 1400, opponentElo: 1650, weaknessScorePercent: 45 })
    expect(normal.learningElo).toBe(1475)
    expect(normal.challengeElo).toBe(1575)
    expect(normal.actualOpponentElo).toBe(1650)
  })

  it('detects opening weaknesses by color and phase weaknesses from coaching profile', () => {
    const player = makePlayer('p1', 'Alice')
    const g1 = makeGame({
      id: 'g1',
      white: 'Alice',
      black: 'Bob',
      eco: 'C18',
      opening: 'French Defense: Winawer',
      result: '0-1',
      movesPgn: FRENCH_MOVES
    })
    const g2 = makeGame({
      id: 'g2',
      white: 'Alice',
      black: 'Carol',
      eco: 'C18',
      opening: 'French Defense: Winawer',
      result: '0-1',
      movesPgn: FRENCH_MOVES
    })
    const g3 = makeGame({
      id: 'g3',
      white: 'Dave',
      black: 'Alice',
      eco: 'B18',
      opening: 'Caro-Kann Defense',
      result: '0-1',
      movesPgn: CARO_MOVES
    })

    const frenchOpening = {
      eco: 'C18',
      name: 'French Defense: Winawer',
      family: 'semi-open' as const,
      moves: 'e4 e6 d4 d5 Nc3 Bb4',
      matchedPlies: 6
    }
    const frenchMovesMock = Array.from({ length: 12 }, (_, i) => ({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: (i % 2 === 0 ? 'w' : 'b') as 'w' | 'b',
      san: i === 10 ? 'a3' : 'e4',
      uci: i === 10 ? 'a2a3' : 'e2e4',
      fenBefore: '',
      fenAfter: '',
      bestMove: 'd4d5',
      scoreBeforeWhite: 20,
      scoreAfterWhite: i === 10 ? -120 : 15,
      centipawnLoss: i === 10 ? 140 : 10,
      winPercentDrop: i === 10 ? 16 : 1,
      classification: i === 10 ? 'mistake' : 'good',
      phase: i < 8 ? 'opening' : 'middlegame'
    })) as unknown as FullGameAnalysis['moves']
    const analyses = new Map([
      [
        'g1',
        {
          ...makeAnalysis(frenchMovesMock),
          analysis: { ...makeAnalysis(frenchMovesMock).analysis, opening: frenchOpening }
        }
      ],
      [
        'g2',
        {
          ...makeAnalysis(frenchMovesMock),
          analysis: { ...makeAnalysis(frenchMovesMock).analysis, opening: frenchOpening }
        }
      ]
    ])

    const profile = buildPlayerCoachingProfile(player, [g1, g2, g3], analyses, { fideRating: 1450 })
    const weaknesses = detectPlayerWeaknesses(profile)
    expect(weaknesses.length).toBeGreaterThanOrEqual(3)
    const frenchWeak = weaknesses.find((w) => w.kind === 'opening' && w.titleEs.toLowerCase().includes('french'))
    expect(frenchWeak).toBeDefined()
    expect(frenchWeak?.side).toBe('w')
    expect(frenchWeak?.scorePercent).toBe(0)
  })

  it('finds best matching games for Spanish keyword queries and extracts a valid tabiya prefix', () => {
    const player = makePlayer('p1', 'Alice')
    const frenchGame = makeGame({
      id: 'gf',
      white: 'Alice',
      black: 'Rival F',
      whiteElo: 1450,
      blackElo: 1540,
      eco: 'C18',
      opening: 'French Defense: Winawer',
      result: '0-1',
      movesPgn: FRENCH_MOVES
    })
    const caroGame = makeGame({
      id: 'gc',
      white: 'Rival C',
      black: 'Alice',
      whiteElo: 1500,
      blackElo: 1450,
      eco: 'B18',
      opening: 'Caro-Kann Defense',
      result: '1-0',
      movesPgn: CARO_MOVES
    })
    const analyses = new Map([
      [
        'gf',
        makeAnalysis([
          {
            ply: 15,
            moveNumber: 8,
            color: 'w',
            san: 'Bd3',
            uci: 'f1d3',
            fenBefore: '',
            fenAfter: '',
            bestMove: 'c1e3',
            scoreBeforeWhite: 20,
            scoreAfterWhite: -100,
            centipawnLoss: 120,
            winPercentDrop: 14,
            classification: 'mistake',
            phase: 'opening'
          } as unknown as FullGameAnalysis['moves'][number]
        ])
      ]
    ])
    const profile = buildPlayerCoachingProfile(player, [frenchGame, caroGame], analyses, { fideRating: 1450 })

    const frenchRecs = findBestTrainingGames({
      player,
      profile,
      weakness: null,
      customQuery: 'francesa',
      playerGames: [frenchGame, caroGame],
      analyses,
      playerElo: 1450
    })
    expect(frenchRecs.length).toBe(1)
    expect(frenchRecs[0].game.id).toBe('gf')
    expect(frenchRecs[0].keyMovesSan.length).toBeGreaterThanOrEqual(6)
    expect(frenchRecs[0].clonePlan.learningElo).toBe(1525)

    const caroRecs = findBestTrainingGames({
      player,
      profile,
      weakness: null,
      customQuery: 'caro kann',
      playerGames: [frenchGame, caroGame],
      analyses,
      playerElo: 1450
    })
    expect(caroRecs.length).toBe(1)
    expect(caroRecs[0].game.id).toBe('gc')

    const blackOnly = findBestTrainingGames({
      player,
      profile,
      weakness: null,
      customSide: 'b',
      playerGames: [frenchGame, caroGame],
      analyses,
      playerElo: 1450
    })
    expect(blackOnly.length).toBe(1)
    expect(blackOnly[0].game.id).toBe('gc')
  })

  it('matches weaknesses by alias and phase topics for the training filter', () => {
    const french = {
      id: 'opening:w:C18:french',
      kind: 'opening' as const,
      titleEs: 'French Defense: Winawer (Blancas)',
      titleEn: 'French Defense: Winawer (White)',
      subtitleEs: 'C18 · 2 part.',
      subtitleEn: 'C18 · 2 games',
      severity: 10,
      games: 2,
      scorePercent: 0,
      avgAcpl: null,
      side: 'w' as const,
      eco: 'C18',
      openingName: 'French Defense: Winawer'
    }
    const endgames = {
      id: 'phase:endgame',
      kind: 'phase' as const,
      titleEs: 'Finales',
      titleEn: 'Endgames',
      subtitleEs: '3 part.',
      subtitleEn: '3 games',
      severity: 8,
      games: 3,
      scorePercent: null,
      avgAcpl: 70,
      phase: 'endgame' as const
    }
    expect(weaknessMatchesQuery(french, 'francesa')).toBe(true)
    expect(weaknessMatchesQuery(french, 'winawer')).toBe(true)
    expect(weaknessMatchesQuery(french, 'caro kann')).toBe(false)
    expect(weaknessMatchesQuery(endgames, 'finales')).toBe(true)
    expect(weaknessMatchesQuery(endgames, 'endgame')).toBe(true)
    expect(weaknessMatchesQuery(endgames, 'french')).toBe(false)
  })

  it('populates selectable matching topics from repertoire and games when searching beyond detected weaknesses', () => {
    const player = makePlayer('p1', 'Alice')
    const g1 = makeGame({
      id: 'gf1',
      white: 'Alice',
      black: 'Bob',
      whiteElo: 1450,
      blackElo: 1500,
      eco: 'C18',
      opening: 'French Defense: Winawer',
      result: '0-1',
      movesPgn: FRENCH_MOVES
    })
    const g2 = makeGame({
      id: 'gf2',
      white: 'Alice',
      black: 'Carol',
      whiteElo: 1450,
      blackElo: 1520,
      eco: 'C18',
      opening: 'French Defense: Winawer',
      result: '0-1',
      movesPgn: FRENCH_MOVES
    })
    const gCaro = makeGame({
      id: 'gc1',
      white: 'Dave',
      black: 'Alice',
      whiteElo: 1480,
      blackElo: 1450,
      eco: 'B18',
      opening: 'Caro-Kann Defense: Classical',
      result: '0-1',
      movesPgn: CARO_MOVES
    })
    const libCaro = makeGame({
      id: 'lc1',
      white: 'Eve',
      black: 'Frank',
      whiteElo: 1500,
      blackElo: 1490,
      eco: 'B12',
      opening: 'Caro-Kann Defense: Advance',
      result: '1-0',
      movesPgn: CARO_MOVES
    })

    const analyses = new Map<string, { depth: number; analyzedAt: string; analysis: FullGameAnalysis }>()
    const profile = buildPlayerCoachingProfile(player, [g1, g2, gCaro], analyses, { fideRating: 1450 })
    const weaknesses = detectPlayerWeaknesses(profile)

    // Searching "caro kann" returns a selectable Caro-Kann topic even if only French is flagged as a weakness
    const caroTopics = searchTrainingTopics({
      query: 'caro kann',
      side: 'all',
      weaknesses,
      profile,
      player,
      playerGames: [g1, g2, gCaro],
      libraryGames: [libCaro],
      analyses,
      limit: 5
    })
    expect(caroTopics.length).toBeGreaterThanOrEqual(1)
    expect(caroTopics[0].kind).toBe('opening')
    expect(caroTopics[0].openingName?.toLowerCase()).toContain('caro-kann')
    expect(caroTopics[0].side).toBe('b')

    // Selecting that topic drives findBestTrainingGames directly
    const recs = findBestTrainingGames({
      player,
      profile,
      weakness: caroTopics[0],
      customQuery: '',
      customSide: 'all',
      playerGames: [g1, g2, gCaro],
      libraryGames: [libCaro],
      analyses,
      playerElo: 1450
    })
    expect(recs.some((r) => r.game.id === 'gc1')).toBe(true)

    // Side filter 'b' excludes White-only topics and keeps Black-compatible items
    const blackTopics = searchTrainingTopics({
      query: '',
      side: 'b',
      weaknesses,
      profile,
      player,
      playerGames: [g1, g2, gCaro],
      libraryGames: [libCaro],
      analyses,
      limit: 5
    })
    expect(blackTopics.every((t) => !t.side || t.side === 'b')).toBe(true)

    const whiteCaroTopics = searchTrainingTopics({
      query: 'caro kann',
      side: 'w',
      weaknesses,
      profile,
      player,
      playerGames: [g1, g2, gCaro],
      libraryGames: [libCaro],
      analyses,
      limit: 5
    })
    expect(whiteCaroTopics.every((t) => !t.side || t.side === 'w')).toBe(true)
    // Library Caro-Kann game is eligible with side 'w'
    expect(whiteCaroTopics.some((t) => t.openingName?.toLowerCase().includes('caro-kann'))).toBe(true)
  })
})
