import { describe, expect, it } from 'vitest'
import { parseFideIds } from './chessResultsPgns'

describe('parseFideIds', () => {
  it('reads IDs separated by lines, commas or spaces', () => {
    expect(parseFideIds('3464687\n3490718, 81418337')).toEqual(['3464687', '3490718', '81418337'])
  })

  it('accepts ratings.fide.com profile URLs and removes duplicates', () => {
    expect(
      parseFideIds('https://ratings.fide.com/profile/3464687\n3464687\nhttps://ratings.fide.com/profile/3490718')
    ).toEqual(['3464687', '3490718'])
  })

  it('ignores tokens that are not 4-12 digit FIDE IDs', () => {
    expect(parseFideIds('abc 42 123 1234567890123')).toEqual([])
  })
})
