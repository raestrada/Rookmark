import { describe, expect, it } from 'vitest'
import { cleanHandle, doesGameMatchFollowedPlayer } from './onlineGames'

describe('doesGameMatchFollowedPlayer', () => {
  it('matches by FIDE ID first when present in PGN headers', () => {
    const player = { name: 'Ling Gomez, Keiko Kim', fideId: '3657248' }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'K. Ling',
        black: 'Opponent',
        pgn: '[WhiteFideId "3657248"]\n[BlackFideId "9999999"]\n\n1. e4 e5 1-0'
      })
    ).toBe(true)

    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Ling Gomez, Other',
        black: 'Opponent',
        pgn: '[WhiteFideId "1111111"]\n[BlackFideId "2222222"]\n\n1. e4 e5 1-0'
      })
    ).toBe(false)
  })

  it('requires primary surname + token overlap to avoid false positives', () => {
    const player = { name: 'Estrada Cortes, Victoria Sofia', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Victoria Sofia Estrada Cortes',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(true)

    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Estrada, Rodrigo',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(false)
  })
})

describe('cleanHandle', () => {
  it('extracts usernames from @handles and full Lichess/Chess.com URLs', () => {
    expect(cleanHandle('@MagnusCarlsen')).toBe('MagnusCarlsen')
    expect(cleanHandle('https://lichess.org/@/DrNykterstein')).toBe('DrNykterstein')
    expect(cleanHandle('https://www.chess.com/member/hikaru')).toBe('hikaru')
    expect(cleanHandle('   ')).toBeNull()
  })
})
