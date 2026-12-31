export interface Tournament {
  id: string
  name: string
  sourceUrl: string | null
  federation: string | null
  dateText: string | null
  year: number | null
  importedAt: string
  filename: string | null
  playersCount: number
  isDemo: boolean
  currentRound: number | null
  totalRounds: number | null
  isFinal: boolean
  lastSourceUpdate: string | null
  sourceKey: string | null
  autoUpdate: boolean
  snapshotsCount: number
}

export interface TournamentSnapshot {
  id: string
  tournamentId: string
  round: number | null
  isFinal: boolean
  snapshotType: string | null
  lastSourceUpdate: string | null
  filename: string | null
  playersCount: number
  importedAt: string
}

export interface Player {
  id: string
  fideId: string | null
  name: string
  normalizedName: string
  federation: string | null
  title: string | null
  sex: string | null
  birthYear: number | null
  club: string | null
}

export interface TournamentPlayer extends Player {
  tournamentId: string
  rank: number | null
  ratingUsed: number | null
  fideRating: number | null
  nationalRating: number | null
  points: number | null
  performance: number | null
  board: number | null
  age: number | null
  rawJson: string | null
}

export interface Game {
  id: string
  tournamentId: string | null
  white: string
  black: string
  event: string | null
  site: string | null
  date: string | null
  result: string
  round: string | null
  pgn: string
  source: string
  lichessId: string | null
  lichessUrl: string | null
  importedAt: string
  /** Classical/standard, rapid or blitz. Unknown PGNs default to standard. */
  timeControl?: GameTimeControl
}

export type GameTimeControl = 'standard' | 'rapid' | 'blitz'
export type GameTimeControlFilter = GameTimeControl | 'all'

export interface PlayerDuplicateEntry {
  id: string
  name: string
  fideId: string | null
}

export interface PlayerDuplicateGroup {
  keeperId: string
  keeperName: string
  reason: 'fide' | 'name'
  duplicates: PlayerDuplicateEntry[]
}

export interface PlayerDuplicatePreview {
  groups: PlayerDuplicateGroup[]
  playersBefore: number
  playersAfter: number
  duplicatesRemoved: number
}

export interface PlayerDedupeResult {
  groupsMerged: number
  playersRemoved: number
  playersBefore: number
  playersAfter: number
}

export interface ClubSummary {
  key: string
  name: string
  country: string | null
  playerCount: number
  averageAge: number | null
  averageRating: number | null
  averageFideRating: number | null
  averagePerformance: number | null
  averageScorePercent: number | null
  tournaments: number
  titles: number
  podiums: number
}

export interface ClubPlayerSummary {
  id: string
  name: string
  federation: string | null
  title: string | null
  birthYear: number | null
  rating: number | null
  fideRating: number | null
  tournaments: number
  titles: number
  podiums: number
  averagePerformance: number | null
  averageScorePercent: number | null
  lastSeen: string | null
}

export interface ClubWin {
  tournamentId: string
  tournamentName: string
  dateText: string | null
  playerId: string
  playerName: string
}

export interface ClubDetail {
  summary: ClubSummary
  players: ClubPlayerSummary[]
  wins: ClubWin[]
}

export interface ClubDuplicateVariant {
  key: string
  name: string
  playerCount: number
  sharedPlayers: number
}

export interface ClubDuplicateGroup {
  keeperKey: string
  keeperName: string
  country: string | null
  playerCount: number
  variants: ClubDuplicateVariant[]
}

export interface ClubDuplicatePreview {
  groups: ClubDuplicateGroup[]
  clubsBefore: number
  clubsAfter: number
  clubsRemoved: number
}

export interface ClubDedupeResult {
  groupsMerged: number
  clubsRemoved: number
  clubsBefore: number
  clubsAfter: number
}

export interface AutoLinkResult {
  gamesChecked: number
  gamesLinked: number
  linksAdded: number
  playersCreated: number
  fideIdsAssigned: number
  ambiguousSides: number
  unmatchedSides: number
  unlinkedBefore: number
  unlinkedAfter: number
}

export interface FollowedPlayer extends Player {
  note: string | null
  followedAt: string
  tournamentsCount: number
  averageScore: number | null
  averageScorePercent: number | null
  latestTournament: string | null
}

export type PlayerDirectorySort = 'relevance' | 'name' | 'rating' | 'tournaments' | 'games' | 'score' | 'recent'

/**
 * "Info" means the player has material attached in the local workspace:
 * tournament participation, linked PGN games, or both.
 */
export type PlayerInfoFilter = 'all' | 'with' | 'without' | 'tournaments' | 'pgns' | 'both'

export type PlayerAgeFilter =
  'all' | 'u8' | 'u10' | 'u12' | 'u14' | 'u16' | 'u18' | 'u20' | 'absolute' | 'senior50' | 'senior65' | 'unknown'

export interface PlayerDirectoryEntry extends Player {
  /** Estimated rating derived from tournament data. */
  rating: number | null
  /** Official Standard/Rapid/Blitz rating saved from FIDE. */
  fideRating: number | null
  tournamentsCount: number
  gamesCount: number
  /** Follow state doubles as a highlight/filter, not as a separate page. */
  isFollowed: boolean
  /** Primary favorite is pinned first in directory listings. */
  isPrimary: boolean
  averageScorePercent: number | null
  latestTournament: string | null
  followedAt: string | null
}

export interface PlayerClub {
  playerId: string
  club: string
  normalizedClub: string
  firstSeen: string | null
  lastSeen: string | null
  lastTournamentId: string | null
  lastTournamentDate: string | null
  observations: number
}

export interface ImportMetadata {
  name?: string
  dateText?: string
  sourceUrl?: string
  year?: number
}

export interface ParsedPlayer {
  name: string
  fideId: string | null
  federation: string | null
  title: string | null
  sex: string | null
  birthYear: number | null
  club: string | null
  rank: number | null
  ratingUsed: number | null
  fideRating: number | null
  nationalRating: number | null
  points: number | null
  performance: number | null
  board: number | null
  raw: Record<string, unknown>
}

export interface ParsedTournament {
  name: string
  federation: string | null
  players: ParsedPlayer[]
  sheetNames: string[]
  warnings: string[]
  detectedName?: string | null
  dateText?: string | null
  sourceUrl?: string | null
  sourceKey?: string | null
  isChessResults?: boolean
  round?: number | null
  totalRounds?: number | null
  isFinal?: boolean
  lastSourceUpdate?: string | null
  snapshotType?: 'starting' | 'ranking' | 'pairings' | 'final' | 'details' | 'unknown'
}

export interface ParsedGame {
  id: string
  white: string
  black: string
  event: string | null
  site: string | null
  date: string | null
  round: string | null
  result: string
  pgn: string
  source: string
  lichessId: string | null
  lichessUrl: string | null
  /** Half-moves actually present in the PGN (0 when unknown). */
  plies: number
  /** Optional canonical identity hash computed during PGN parsing. */
  identityKey?: string
}

export interface GameAnalysisSummary {
  gameId: string
  depth: number
  analyzedAt: string
  whiteAccuracy: number
  blackAccuracy: number
  whiteAcpl: number
  blackAcpl: number
  whiteBlunders: number
  blackBlunders: number
  whiteMistakes: number
  blackMistakes: number
  whiteBrilliant: number
  blackBrilliant: number
  openingEco: string | null
  openingName: string | null
  plies: number
}

export interface ParsedPairing {
  round: number
  board: number | null
  whiteName: string
  blackName: string
  whiteTitle: string | null
  blackTitle: string | null
  whiteRating: number | null
  blackRating: number | null
  whitePoints: number | null
  blackPoints: number | null
  result: string
}

export interface TournamentPairing extends ParsedPairing {
  id: string
  tournamentId: string
  whitePlayerId: string | null
  blackPlayerId: string | null
  source: string | null
  importedAt: string
}

export interface PlayerPairingHistory {
  id: string
  tournamentId: string
  tournamentName: string
  dateText: string | null
  round: number
  board: number | null
  whiteName: string
  blackName: string
  whiteRating: number | null
  blackRating: number | null
  whitePlayerId: string | null
  blackPlayerId: string | null
  result: string
}

export interface PlayerFilters {
  query: string
  minAge: string
  maxAge: string
  minFide: string
  maxFide: string
  minNational: string
  maxNational: string
  minRating: string
  maxRating: string
  federation: string
  title: string
  followedOnly: boolean
  unratedOnly: boolean
}

export interface EngineLine {
  multipv: number
  depth: number
  scoreType: 'cp' | 'mate'
  score: number
  pv: string[]
  wdl?: [number, number, number]
}

export interface EngineEvaluation {
  depth: number
  bestMove: string | null
  lines: EngineLine[]
  ponder?: string | null
}

export type GamePhase = 'opening' | 'middlegame' | 'endgame'

export type MoveTag = 'brilliant' | 'tactical' | 'prophylactic' | 'aggressive' | 'sacrifice'

export interface MoveAnalysis {
  ply: number
  moveNumber: number
  color: 'w' | 'b'
  san: string
  uci: string
  fenBefore: string
  fenAfter: string
  scoreBeforeWhite: number
  scoreAfterWhite: number | null
  bestMoveUci: string | null
  bestMoveSan: string | null
  centipawnLoss: number | null
  winPercentDrop: number | null
  classification: 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'unknown'
  phase?: GamePhase
  tags?: MoveTag[]
  secondBestGap?: number | null
}

export interface OnlineChatMessage {
  id: string
  sender: 'w' | 'b' | 'system' | 'spectator'
  name: string
  text: string
  timestamp: number
  movePly?: number
  moveSan?: string
}

export interface OnlineSessionRecord {
  id: string
  gameId: string
  roomCode: string
  gameNumber: number
  playedAt: string
  whiteName: string
  blackName: string
  whitePlayerId: string | null
  blackPlayerId: string | null
  myColor: 'w' | 'b' | null
  result: string
  termination: string | null
  timeControlLabel: string
  unlimited: boolean
  initialFen: string | null
  chat: OnlineChatMessage[]
  notes: string
  updatedAt: string
}

export interface OnlineSessionWithMeta extends OnlineSessionRecord {
  pgn: string
  timeControl: GameTimeControl
  openingEco: string | null
  openingName: string | null
  analysis: GameAnalysisSummary | null
  whitePlayer: Player | null
  blackPlayer: Player | null
}

export interface SaveOnlineSessionInput {
  id?: string
  gameId: string
  roomCode: string
  gameNumber: number
  playedAt: string
  whiteName: string
  blackName: string
  whitePlayerId?: string | null
  blackPlayerId?: string | null
  myColor?: 'w' | 'b' | null
  result: string
  termination?: string | null
  timeControlLabel: string
  unlimited: boolean
  initialFen?: string | null
  chat: OnlineChatMessage[]
  notes?: string
}
