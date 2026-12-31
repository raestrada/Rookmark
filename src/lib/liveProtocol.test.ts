import { describe, expect, it } from 'vitest'
import {
  buildLiveGamePgn,
  DEFAULT_LIVE_START_FEN,
  extractRoomCode,
  formatClockMs,
  fromSharedReviewAnalysis,
  toSharedReviewAnalysis,
  type LiveRoomSnapshot
} from './liveProtocol'
import { classifyGameTimeControl } from './timeControl'
import type { FullGameAnalysis } from '../engine/analysis'

function baseSnapshot(overrides?: Partial<LiveRoomSnapshot>): LiveRoomSnapshot {
  return {
    roomCode: 'K7MP4Q9R',
    serverNow: 1_700_000_000_000,
    createdAt: Date.UTC(2026, 11, 31, 15, 0, 0),
    updatedAt: Date.UTC(2026, 11, 31, 15, 10, 0),
    gameNumber: 1,
    status: 'finished',
    initialFen: DEFAULT_LIVE_START_FEN,
    timeControl: { initialMs: 300_000, incrementMs: 3000, unlimited: false, label: '5+3' },
    allowTakebacks: true,
    allowSpectators: true,
    white: { name: 'Profe Rodrigo', connected: true, connectedAt: 1 },
    black: { name: 'Alumno Mateo', connected: true, connectedAt: 1 },
    turn: 'w',
    whiteMs: 280_000,
    blackMs: 270_000,
    clockRunning: false,
    lastClockAt: null,
    moves: [
      {
        ply: 1,
        uci: 'e2e4',
        san: 'e4',
        from: 'e2',
        to: 'e4',
        fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        color: 'w',
        whiteMs: 300_000,
        blackMs: 300_000,
        spentMs: 0,
        timestamp: 1
      },
      {
        ply: 2,
        uci: 'e7e5',
        san: 'e5',
        from: 'e7',
        to: 'e5',
        fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        color: 'b',
        whiteMs: 300_000,
        blackMs: 298_000,
        spentMs: 5000,
        timestamp: 2
      }
    ],
    result: '1-0',
    termination: 'resign',
    drawOfferBy: null,
    takebackOfferBy: null,
    rematchOfferBy: null,
    chat: [],
    review: {
      ply: 2,
      leaderName: null,
      variation: null,
      annotations: { ply: 2, arrows: [], squares: {} },
      sharedAnalysis: null,
      analyzingBy: null
    },
    ...overrides
  }
}

describe('liveProtocol', () => {
  it('extracts room codes from raw codes and invite URLs', () => {
    expect(extractRoomCode('k7mp4q9r')).toBe('K7MP4Q9R')
    expect(extractRoomCode('  https://rookmark.app/#/play/K7MP4Q9R  ')).toBe('K7MP4Q9R')
    expect(extractRoomCode('http://localhost:5173/#/play/abcd2345?x=1')).toBe('ABCD2345')
    expect(extractRoomCode('bad')).toBeNull()
    expect(extractRoomCode('OOOO1111')).toBeNull() // 0, 1, O excluded by alphabet
  })

  it('formats clocks with tenths under 20s and hours when needed', () => {
    expect(formatClockMs(300_000)).toBe('05:00')
    expect(formatClockMs(12_450)).toBe('0:12.4')
    expect(formatClockMs(0)).toBe('0:00.0')
    expect(formatClockMs(3_665_000)).toBe('1:01:05')
  })

  it('builds timed PGN compatible with classifyGameTimeControl', () => {
    const pgn = buildLiveGamePgn(baseSnapshot())
    expect(pgn).toContain('[TimeControl "5+3"]')
    expect(pgn).toContain('[Result "1-0"]')
    expect(pgn).toContain('{[%clk 0:05:00]}')
    expect(classifyGameTimeControl({ pgn })).toBe('blitz')

    const rapidPgn = buildLiveGamePgn(
      baseSnapshot({
        timeControl: { initialMs: 900_000, incrementMs: 10_000, unlimited: false, label: '15+10' }
      })
    )
    expect(classifyGameTimeControl({ pgn: rapidPgn })).toBe('rapid')

    const coachPgn = buildLiveGamePgn(
      baseSnapshot({
        timeControl: { initialMs: 0, incrementMs: 0, unlimited: true, label: '∞' }
      })
    )
    expect(coachPgn).toContain('[TimeControl "-"]')
    expect(coachPgn).not.toContain('%clk')
    expect(classifyGameTimeControl({ pgn: coachPgn })).toBe('standard')
  })

  it('includes SetUp and FEN headers for custom starting positions', () => {
    const fen = '8/8/8/4k3/8/4K3/4P3/8 w - - 0 40'
    const pgn = buildLiveGamePgn(
      baseSnapshot({
        initialFen: fen,
        moves: [
          {
            ply: 1,
            uci: 'e2e4',
            san: 'e4',
            from: 'e2',
            to: 'e4',
            fenAfter: '8/8/8/4k3/4P3/4K3/8/8 b - - 0 40',
            color: 'w',
            whiteMs: 0,
            blackMs: 0,
            spentMs: 0,
            timestamp: 1
          }
        ],
        timeControl: { initialMs: 0, incrementMs: 0, unlimited: true, label: '∞' }
      })
    )
    expect(pgn).toContain('[SetUp "1"]')
    expect(pgn).toContain(`[FEN "${fen}"]`)
    expect(pgn).toContain('40. e4')
  })

  it('round-trips SharedReviewAnalysis safely', () => {
    const full: FullGameAnalysis = {
      moves: [],
      whiteAccuracy: 91.2,
      blackAccuracy: 84.5,
      whiteAcpl: 18,
      blackAcpl: 34,
      whiteBlunders: 0,
      blackBlunders: 1,
      whiteMistakes: 1,
      blackMistakes: 2,
      whiteInaccuracies: 2,
      blackInaccuracies: 3,
      keyMoment: null,
      depth: 12
    }
    const shared = toSharedReviewAnalysis(full, 12, 'Coach')
    const hydrated = fromSharedReviewAnalysis(shared)
    expect(hydrated).toEqual(full)
    expect(fromSharedReviewAnalysis(null)).toBeNull()
  })
})
