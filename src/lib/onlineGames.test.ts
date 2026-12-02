import { describe, expect, it } from 'vitest'
import { cleanHandle, condenseTournamentName, doesGameMatchFollowedPlayer, playerNameInfo } from './onlineGames'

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

  it('requires surname + token overlap to avoid false positives', () => {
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

  it('matches reversed order, shortened surnames and "(P)" suffixes', () => {
    const flores = { name: 'Flores Choque, Diana Valeria', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(flores, {
        white: 'Flores, Diana',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(true)
    expect(
      doesGameMatchFollowedPlayer(flores, {
        white: 'Rival',
        black: 'Diana Valeria Flores Choque',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(true)

    const withSuffix = { name: 'Palomo, Martina', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(withSuffix, {
        white: 'Palomo, Martina (P)',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(true)
  })

  it('does not match a namesake that only shares a longer surname', () => {
    const player = { name: 'Rey, Paula', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Araujo Reyes, Paula Elizabeth',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(false)
  })

  it('excludes a side whose FIDE ID differs from the player', () => {
    const player = { name: 'Gonzalez Fuentealba, Sofia Catalina', fideId: '3473767' }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Gonzalez Fuentealba, Sofia Catalina',
        black: 'Rival',
        pgn: '[WhiteFideId "999999"]\n\n1. d4 d5 1-0'
      })
    ).toBe(false)
  })

  it('does not match a sibling that shares both surnames', () => {
    const player = { name: 'Herrera Catrilef, Camila Leonor', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Herrera Catrilef, Alison',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(false)
  })

  it('requires the paternal surname when only one surname is present', () => {
    const player = { name: 'Villanueva Guzman, Nicolas Andres', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Puebla Guzman, Nicolas',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(false)
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Villanueva, Nicolas',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(true)
  })

  it('handles names stored without a comma', () => {
    const player = { name: 'Victoria Sofia Estrada Cortes', fideId: null }
    expect(
      doesGameMatchFollowedPlayer(player, {
        white: 'Estrada Cortes, Victoria Sofia',
        black: 'Rival',
        pgn: '1. d4 d5 1-0'
      })
    ).toBe(true)
    const info = playerNameInfo(player.name)
    expect(info.surnames).toContain('estrada')
    expect(info.surnames).toContain('cortes')
  })
})

describe('condenseTournamentName', () => {
  it('keeps the distinctive words of an event name', () => {
    expect(condenseTournamentName('CAMPEONATO NACIONAL IMPAR DE AJEDREZ 2026 SUB 11 - FEMENINO')?.toLowerCase()).toContain('impar')
    expect(condenseTournamentName('XIII PANAMERICANO ESCOLAR DE AJEDREZ PARAGUAY 2024 7 GIRLS')?.toLowerCase()).toContain('paraguay')
    expect(condenseTournamentName('TORNEO')).toBeNull()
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
