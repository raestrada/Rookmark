import type { ArchetypeId } from './playerArchetype'
import type { OpeningFamily } from './openings'

export type ImprovementFocusId =
  'tactics' | 'attack' | 'prophylaxis' | 'endgame' | 'positional' | 'opening' | 'conversion'

export interface CuratedMasterGame {
  id: string
  titleEs: string
  titleEn: string
  white: string
  black: string
  whiteElo?: number
  blackElo?: number
  year: number
  event: string
  result: '1-0' | '0-1' | '1/2-1/2'
  eco: string
  opening: string
  family: OpeningFamily
  perspective: 'w' | 'b'
  archetypes: ArchetypeId[]
  focuses: ImprovementFocusId[]
  whyEs: string
  whyEn: string
  watchForEs: string[]
  watchForEn: string[]
  pgn: string
}

/**
 * Curated collection of iconic, instructive master games.
 * Serves both as a timeless classic discovery pool and as an offline fallback
 * when the Lichess Masters Explorer API is unreachable.
 */
export const CURATED_MASTER_GAMES: CuratedMasterGame[] = [
  {
    id: 'morphy-opera-1858',
    titleEs: 'La Partida de la Ópera',
    titleEn: 'The Opera Game',
    white: 'Morphy, Paul',
    black: 'Duke Karl / Count Isouard',
    year: 1858,
    event: 'Paris Opera',
    result: '1-0',
    eco: 'C41',
    opening: 'Philidor Defense',
    family: 'open',
    perspective: 'w',
    archetypes: ['attacker', 'tactician'],
    focuses: ['opening', 'attack', 'tactics'],
    whyEs:
      'La lección definitiva sobre desarrollo rápido, columnas abiertas y cómo castigar un rey atrapado en el centro.',
    whyEn: 'The ultimate lesson on rapid development, open files, and punishing an uncastled king in the center.',
    watchForEs: [
      'Cada jugada de Morphy desarrolla una pieza con amenaza.',
      'El sacrificio de caballo en b5 (10. Nxb5!) abre la columna d para las torres.',
      'El sacrificio final de dama (16. Qb8+!) ilustra la fuerza de las piezas clavadas.'
    ],
    watchForEn: [
      'Every move by Morphy develops a piece with a threat.',
      'The knight sacrifice on b5 (10. Nxb5!) rips open the d-file for the rooks.',
      'The final queen sacrifice (16. Qb8+!) showcases the power of pins.'
    ],
    pgn: `[Event "Paris Opera"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Morphy, Paul"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]
[ECO "C41"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`
  },
  {
    id: 'kasparov-topalov-1999',
    titleEs: 'La Inmortal de Kasparov',
    titleEn: "Kasparov's Immortal",
    white: 'Kasparov, Garry',
    black: 'Topalov, Veselin',
    whiteElo: 2812,
    blackElo: 2700,
    year: 1999,
    event: 'Wijk aan Zee',
    result: '1-0',
    eco: 'B07',
    opening: 'Pirc Defense',
    family: 'semi-open',
    perspective: 'w',
    archetypes: ['attacker', 'tactician', 'universal'],
    focuses: ['attack', 'tactics', 'conversion'],
    whyEs:
      'Un modelo inolvidable de cálculo concreto e iniciativa imparable sacrificando ambas torres para cazar al rey rival.',
    whyEn:
      'An unforgettable model of concrete calculation and unstoppable initiative, sacrificing both rooks in a king hunt.',
    watchForEs: [
      '24. Rxd4! inicia una secuencia táctica forzada de más de 15 jugadas.',
      'La jugada silenciosa 36. Bf1! corta todas las escapatorias del rey negro.',
      'Cómo mantener la iniciativa sin dejar respirar al oponente ni un solo tiempo.'
    ],
    watchForEn: [
      '24. Rxd4! sparks a forcing tactical sequence spanning over 15 moves.',
      'The quiet move 36. Bf1! seals off every escape square for the Black king.',
      'How to sustain initiative without giving the opponent a single tempo to regroup.'
    ],
    pgn: `[Event "Hoogovens Group A"]
[Site "Wijk aan Zee NED"]
[Date "1999.01.20"]
[White "Kasparov, Garry"]
[Black "Topalov, Veselin"]
[WhiteElo "2812"]
[BlackElo "2700"]
[Result "1-0"]
[ECO "B07"]

1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7
8. Bh6 Bxh6 9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O
14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6 17. g3 Kb8 18. Na5 Ba8 19. Bh3 d5
20. Qf4+ Ka7 21. Rhe1 d4 22. Nd5 Nbxd5 23. exd5 Qd6 24. Rxd4 cxd4 25. Re7+ Kb6
26. Qxd4+ Kxa5 27. b4+ Ka4 28. Qc3 Qxd5 29. Ra7 Bb7 30. Rxb7 Qc4 31. Qxf6 Kxa3
32. Qxa6+ Kxb4 33. c3+ Kxc3 34. Qa1+ Kd2 35. Qb2+ Kd1 36. Bf1 Rd2 37. Rd7 Rxd7
38. Bxc4 bxc4 39. Qxh8 Rd3 40. Qa8 c3 41. Qa4+ Ke1 42. f4 f5 43. Kc1 Rd2 44. Qa7 1-0`
  },
  {
    id: 'byrne-fischer-1956',
    titleEs: 'La Partida del Siglo',
    titleEn: 'The Game of the Century',
    white: 'Byrne, Donald',
    black: 'Fischer, Robert James',
    year: 1956,
    event: 'Rosenwald Memorial',
    result: '0-1',
    eco: 'D92',
    opening: 'Grünfeld Defense',
    family: 'semi-closed',
    perspective: 'b',
    archetypes: ['tactician', 'attacker', 'practical_fighter'],
    focuses: ['tactics', 'opening', 'attack'],
    whyEs:
      'Fischer, con solo 13 años, demuestra cómo castigar la pérdida de tiempos en la apertura con un sacrificio de dama devastador.',
    whyEn: 'At just 13 years old, Fischer punishes wasted opening tempos with a jaw-dropping queen sacrifice.',
    watchForEs: [
      '11... Na4! ataca el centro y descoordina las piezas blancas.',
      '17... Be6!! entrega la dama a cambio de una red de piezas menores imparable.',
      'El famoso "molino" con el alfil y el caballo en c2 barre toda la segunda fila.'
    ],
    watchForEn: [
      '11... Na4! strikes at the center and uncoordinates White pieces.',
      '17... Be6!! sacrifices the queen for an unstoppable swarm of minor pieces.',
      'The famous windmill with bishop and knight on c2 sweeps the entire second rank.'
    ],
    pgn: `[Event "Third Rosenwald Trophy"]
[Site "New York, NY USA"]
[Date "1956.10.17"]
[White "Byrne, Donald"]
[Black "Fischer, Robert James"]
[Result "0-1"]
[ECO "D92"]

1. Nf3 Nf6 2. c4 g6 3. Nc3 Bg7 4. d4 O-O 5. Bf4 d5 6. Qb3 dxc4 7. Qxc4 c6
8. e4 Nbd7 9. Rd1 Nb6 10. Qc5 Bg4 11. Bg5 Na4 12. Qa3 Nxc3 13. bxc3 Nxe4
14. Bxe7 Qb6 15. Bc4 Nxc3 16. Bc5 Rfe8+ 17. Kf1 Be6 18. Bxb6 Bxc4+ 19. Kg1 Ne2+
20. Kf1 Nxd4+ 21. Kg1 Ne2+ 22. Kf1 Nc3+ 23. Kg1 axb6 24. Qb4 Ra4 25. Qxb6 Nxd1
26. h3 Rxa2 27. Kh2 Nxf2 28. Re1 Rxe1 29. Qd8+ Bf8 30. Nxe1 Bd5 31. Nf3 Ne4
32. Qb8 b5 33. h4 h5 34. Ne5 Kg7 35. Kg1 Bc5+ 36. Kf1 Ng3+ 37. Ke1 Bb4+
38. Kd1 Bb3+ 39. Kc1 Ne2+ 40. Kb1 Nc3+ 41. Kc1 Rc2# 0-1`
  },
  {
    id: 'karpov-unzicker-1974',
    titleEs: 'La Obra Maestra de Profilaxis',
    titleEn: 'The Masterpiece of Prophylaxis',
    white: 'Karpov, Anatoly',
    black: 'Unzicker, Wolfgang',
    whiteElo: 2700,
    blackElo: 2535,
    year: 1974,
    event: 'Nice Olympiad',
    result: '1-0',
    eco: 'C98',
    opening: 'Ruy Lopez: Closed Chigorin',
    family: 'open',
    perspective: 'w',
    archetypes: ['prophylactic', 'endgame_technician', 'universal'],
    focuses: ['prophylaxis', 'positional', 'conversion'],
    whyEs:
      'Karpov enseña el arte de anular todo contrajuego rival antes de iniciar el ataque decisivo en el otro flanco.',
    whyEn:
      'Karpov teaches the art of neutralizing every drop of counterplay before launching the decisive wing attack.',
    watchForEs: [
      '24. Ba7!! cierra permanentemente la columna a y deja a las torres negras sin vida.',
      'Observa cómo Karpov maniobra con paciencia (f3, Nf2, g4) sin prisa alguna.',
      'El principio de las dos debilidades: una vez inmovilizado el flanco de dama, el golpe llega por el flanco de rey.'
    ],
    watchForEn: [
      '24. Ba7!! permanently seals the a-file, leaving Black rooks lifeless.',
      'Notice how Karpov maneuvers patiently (f3, Nf2, g4) with zero rush.',
      'The principle of two weaknesses: once the queenside is frozen, the decisive strike lands on the kingside.'
    ],
    pgn: `[Event "Nice Olympiad"]
[Site "Nice FRA"]
[Date "1974.06.18"]
[White "Karpov, Anatoly"]
[Black "Unzicker, Wolfgang"]
[WhiteElo "2700"]
[BlackElo "2535"]
[Result "1-0"]
[ECO "C98"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6
8. c3 O-O 9. h3 Na5 10. Bc2 c5 11. d4 Qc7 12. Nbd2 Nc6 13. d5 Nd8 14. a4 Rb8
15. axb5 axb5 16. b4 Nb7 17. Nf1 Bd7 18. Be3 Ra8 19. Qd2 Rfc8 20. Bd3 g6
21. Ng3 Bf8 22. Ra2 c4 23. Bb1 Qd8 24. Ba7 Ne8 25. Bc2 Nc7 26. Rea1 Qe7
27. Bb1 Be8 28. Ne2 Nd8 29. Nh2 Bg7 30. f4 f6 31. f5 g5 32. Bc2 Bf7 33. Ng3 Nb7
34. Bd1 h6 35. Bh5 Qe8 36. Qd1 Nd8 37. Ra3 Kf8 38. R1a2 Kg8 39. Ng4 Kf8
40. Ne3 Kg8 41. Bxf7+ Nxf7 42. Qh5 Nd8 43. Qg6 Kf8 44. Nh5 1-0`
  },
  {
    id: 'capablanca-tartakower-1924',
    titleEs: 'Actividad del Rey en Finales de Torres',
    titleEn: 'King Activity in Rook Endgames',
    white: 'Capablanca, Jose Raul',
    black: 'Tartakower, Savielly',
    year: 1924,
    event: 'New York International',
    result: '1-0',
    eco: 'A85',
    opening: 'Dutch Defense',
    family: 'semi-closed',
    perspective: 'w',
    archetypes: ['endgame_technician', 'prophylactic', 'universal'],
    focuses: ['endgame', 'conversion', 'positional'],
    whyEs:
      'Uno de los finales de torres más instructivos de la historia: Capablanca entrega dos peones solo para activar su rey y crear un peón pasado imparable.',
    whyEn:
      'One of the most instructive rook endgames ever played: Capablanca gives up two pawns purely to unleash his king and create an unstoppable passer.',
    watchForEs: [
      '35. Kg3! — en finales de torres, un rey activo vale más que uno o dos peones.',
      'Observa cómo Capablanca calcula exactamente cuándo sacrificar el peón de c3 y el de f2.',
      'La coordinación perfecta entre rey, torre y peón pasado conectado.'
    ],
    watchForEn: [
      '35. Kg3! — in rook endgames, an active king is worth more than one or two pawns.',
      'Watch how Capablanca calculates the exact moment to sacrifice the c3 and f2 pawns.',
      'Textbook coordination between king, rook, and passed pawn.'
    ],
    pgn: `[Event "New York"]
[Site "New York, NY USA"]
[Date "1924.03.23"]
[White "Capablanca, Jose Raul"]
[Black "Tartakower, Savielly"]
[Result "1-0"]
[ECO "A85"]

1. d4 e6 2. Nf3 f5 3. c4 Nf6 4. Bg5 Be7 5. Nc3 O-O 6. e3 b6 7. Bd3 Bb7
8. O-O Qe8 9. Qe2 Ne4 10. Bxe7 Nxc3 11. bxc3 Qxe7 12. a4 Bxf3 13. Qxf3 Nc6
14. Rfb1 Rae8 15. Qh3 Rf6 16. f4 Na5 17. Qf3 d6 18. Re1 Qd7 19. e4 fxe4
20. Qxe4 g6 21. g3 Kf8 22. Kg2 Rf7 23. h4 d5 24. cxd5 exd5 25. Qxe8+ Qxe8
26. Rxe8+ Kxe8 27. h5 Rf6 28. hxg6 hxg6 29. Rh1 Kf8 30. Rh7 Rc6 31. g4 Nc4
32. g5 Ne3+ 33. Kf3 Nf5 34. Bxf5 gxf5 35. Kg3 Rxc3+ 36. Kh4 Rf3 37. g6 Rxf4+
38. Kg5 Re4 39. Kf6 Kg8 40. Rg7+ Kh8 41. Rxc7 Re8 42. Kxf5 Re4 43. Kf6 Rf4+
44. Ke5 Rg4 45. g7+ Kg8 46. Rxa7 Rg1 47. Kxd5 Rc1 48. Kd6 Rc2 49. d5 Rc1
50. Rc7 Ra1 51. Kc6 Rxa4 52. d6 1-0`
  },
  {
    id: 'fischer-spassky-1972-g6',
    titleEs: 'La Sinfonía del Campeonato Mundial (Partida 6)',
    titleEn: 'World Championship Symphony (Game 6)',
    white: 'Fischer, Robert James',
    black: 'Spassky, Boris',
    whiteElo: 2785,
    blackElo: 2660,
    year: 1972,
    event: 'World Championship Match, Reykjavik',
    result: '1-0',
    eco: 'D59',
    opening: "Queen's Gambit Declined: Tartakower",
    family: 'closed',
    perspective: 'w',
    archetypes: ['universal', 'prophylactic'],
    focuses: ['positional', 'conversion', 'attack'],
    whyEs:
      'Fischer sorprende jugando 1. c4 y da una clase magistral de juego estratégico fluido que se transforma naturalmente en ataque al rey.',
    whyEn:
      'Fischer surprises with 1. c4 and delivers a masterclass in harmonious strategic play that flows naturally into a kingside attack.',
    watchForEs: [
      '14. Bb5! y 20. e4! muestran cómo ganar espacio central paso a paso.',
      '26. f4! y 28. Rf1! preparan la entrada demoledora de las torres por el flanco de rey.',
      'Incluso Spassky aplaudió al final: un ejemplo puro de armonía entre estrategia y táctica.'
    ],
    watchForEn: [
      '14. Bb5! and 20. e4! show how to seize central space step by step.',
      '26. f4! and 28. Rf1! prepare a crushing rook lift on the kingside.',
      'Even Spassky applauded at the end — pure harmony of strategy and tactics.'
    ],
    pgn: `[Event "World Championship 28th"]
[Site "Reykjavik ISL"]
[Date "1972.07.23"]
[White "Fischer, Robert James"]
[Black "Spassky, Boris"]
[WhiteElo "2785"]
[BlackElo "2660"]
[Result "1-0"]
[ECO "D59"]

1. c4 e6 2. Nf3 d5 3. d4 Nf6 4. Nc3 Be7 5. Bg5 O-O 6. e3 h6 7. Bh4 b6
8. cxd5 Nxd5 9. Bxe7 Qxe7 10. Nxd5 exd5 11. Rc1 Be6 12. Qa4 c5 13. Qa3 Rc8
14. Bb5 a6 15. dxc5 bxc5 16. O-O Ra7 17. Be2 Nd7 18. Nd4 Qf8 19. Nxe6 fxe6
20. e4 d4 21. f4 Qe7 22. e5 Rb8 23. Bc4 Kh8 24. Qh3 Nf8 25. b3 a5 26. f5 exf5
27. Rxf5 Nh7 28. Rcf1 Qd8 29. Qg3 Re7 30. h4 Rbb7 31. e6 Rbc7 32. Qe5 Qe8
33. a4 Qd8 34. R1f2 Qe8 35. R2f3 Qd8 36. Bd3 Qe8 37. Qe4 Nf6 38. Rxf6 gxf6
39. Rxf6 Kg8 40. Bc4 Kh8 41. Qf4 1-0`
  },
  {
    id: 'rotlewi-rubinstein-1907',
    titleEs: 'La Inmortal de Rubinstein',
    titleEn: "Rubinstein's Immortal",
    white: 'Rotlewi, Georg',
    black: 'Rubinstein, Akiba',
    year: 1907,
    event: 'Lodz',
    result: '0-1',
    eco: 'D32',
    opening: 'Tarrasch Defense',
    family: 'closed',
    perspective: 'b',
    archetypes: ['tactician', 'attacker', 'universal'],
    focuses: ['tactics', 'attack', 'positional'],
    whyEs:
      'Posiblemente la combinación más elegante de la historia: Rubinstein coordina todas sus piezas hacia el rey blanco con una precisión artística.',
    whyEn:
      'Arguably the most elegant combination in chess history: Rubinstein aims every single piece at the White king with artistic precision.',
    watchForEs: [
      '22... Rxc3!! y 23... Rd2!! — dos sacrificios consecutivos que sobrecargan la defensa blanca.',
      'Cada pieza negra apunta a la diagonal a8-h1 y a la casilla h2.',
      'Aprende a detectar cuándo un rey carece de defensores locales.'
    ],
    watchForEn: [
      '22... Rxc3!! and 23... Rd2!! — back-to-back sacrifices overloading White defenses.',
      'Every Black piece converges on the a8-h1 diagonal and h2.',
      'Learn to spot when an enemy king lacks local defenders.'
    ],
    pgn: `[Event "Lodz"]
[Site "Lodz POL"]
[Date "1907.12.26"]
[White "Rotlewi, Georg"]
[Black "Rubinstein, Akiba"]
[Result "0-1"]
[ECO "D32"]

1. d4 d5 2. Nf3 e6 3. e3 c5 4. c4 Nc6 5. Nc3 Nf6 6. dxc5 Bxc5 7. a3 a6
8. b4 Bd6 9. Bb2 O-O 10. Qd2 Qe7 11. Bd3 dxc4 12. Bxc4 b5 13. Bd3 Rd8
14. Qe2 Bb7 15. O-O Ne5 16. Nxe5 Bxe5 17. f4 Bc7 18. e4 Rac8 19. e5 Bb6+
20. Kh1 Ng4 21. Be4 Qh4 22. g3 Rxc3 23. gxh4 Rd2 24. Qxd2 Bxe4+ 25. Qg2 Rh3 0-1`
  },
  {
    id: 'saemisch-nimzowitsch-1923',
    titleEs: 'La Inmortal del Zugzwang',
    titleEn: 'The Immortal Zugzwang Game',
    white: 'Saemisch, Friedrich',
    black: 'Nimzowitsch, Aron',
    year: 1923,
    event: 'Copenhagen',
    result: '0-1',
    eco: 'E12',
    opening: "Queen's Indian Defense",
    family: 'semi-closed',
    perspective: 'b',
    archetypes: ['prophylactic', 'endgame_technician', 'practical_fighter'],
    focuses: ['prophylaxis', 'positional'],
    whyEs:
      'Nimzowitsch paraliza completamente a un gran maestro en pleno medio juego hasta dejarlo en zugzwang absoluto con una jugada tranquila de rey.',
    whyEn:
      'Nimzowitsch completely paralyzes a grandmaster in the middlegame, putting him in total zugzwang with a quiet king move.',
    watchForEs: [
      'El control de las casillas negras y el bloqueo de los peones blancos.',
      '25... h6!! — una jugada de espera profiláctica que deja a las blancas sin movimientos útiles.',
      'Demuestra que la restricción posicional puede ser tan letal como un ataque de mate.'
    ],
    watchForEn: [
      'Total dark-square domination and blockade of White pawns.',
      '25... h6!! — a quiet prophylactic waiting move leaving White with no useful move.',
      'Proves that positional restriction can be just as lethal as a mating attack.'
    ],
    pgn: `[Event "Copenhagen"]
[Site "Copenhagen DEN"]
[Date "1923.03.05"]
[White "Saemisch, Friedrich"]
[Black "Nimzowitsch, Aron"]
[Result "0-1"]
[ECO "E12"]

1. d4 Nf6 2. c4 e6 3. Nf3 b6 4. g3 Bb7 5. Bg2 Be7 6. Nc3 O-O 7. O-O d5
8. Ne5 c6 9. cxd5 cxd5 10. Bf4 a6 11. Rc1 b5 12. Qb3 Nc6 13. Nxc6 Bxc6
14. h3 Qd7 15. Kh2 Nh5 16. Bd2 f5 17. Qd1 b4 18. Nb1 Bb5 19. Rg1 Bd6
20. e4 fxe4 21. Qxh5 Rxf2 22. Qg5 Raf8 23. Kh1 R8f5 24. Qe3 Bd3 25. Rce1 h6 0-1`
  },
  {
    id: 'tal-larsen-1965',
    titleEs: 'La Tormenta de Tal (Candidatos 1965)',
    titleEn: "Tal's Storm (Candidates 1965)",
    white: 'Tal, Mikhail',
    black: 'Larsen, Bent',
    year: 1965,
    event: 'Candidates Semifinal, Bled',
    result: '1-0',
    eco: 'B82',
    opening: 'Sicilian Defense: Scheveningen',
    family: 'semi-open',
    perspective: 'w',
    archetypes: ['attacker', 'tactician', 'practical_fighter'],
    focuses: ['attack', 'tactics', 'opening'],
    whyEs:
      'En la partida decisiva del match, Tal desata un sacrificio de pieza en el centro que ilustra cómo crear caos práctico y problemas imposibles de resolver ante el tablero.',
    whyEn:
      'In the deciding game of the match, Tal unleashes a central piece sacrifice showing how to pose unbearable practical problems over the board.',
    watchForEs: [
      '16. Nd5! rompe la estructura siciliana y abre todas las líneas contra el rey en e8.',
      '21. f5! y 23. e6! muestran cómo usar los peones centrales como arietes de ataque.',
      'Ideal para aprender a valorar la iniciativa dinámica por encima del material estático.'
    ],
    watchForEn: [
      '16. Nd5! shatters the Sicilian structure and rips open lines against the e8 king.',
      '21. f5! and 23. e6! use central pawns as battering rams.',
      'Ideal for learning how to value dynamic initiative over static material.'
    ],
    pgn: `[Event "Candidates Semifinal"]
[Site "Bled YUG"]
[Date "1965.08.08"]
[White "Tal, Mikhail"]
[Black "Larsen, Bent"]
[Result "1-0"]
[ECO "B82"]

1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 e6 5. Nc3 d6 6. Be3 Nf6 7. f4 Be7
8. Qf3 O-O 9. O-O-O Qc7 10. Ndb5 Qb8 11. g4 a6 12. Nd4 Nxd4 13. Bxd4 b5
14. g5 Nd7 15. Bd3 b4 16. Nd5 exd5 17. exd5 f5 18. Rde1 Rf7 19. h4 Bb7
20. Bxf5 Rxf5 21. Rxe7 Ne5 22. Qe4 Qf8 23. fxe5 Rf4 24. Qe3 Rf3 25. Qe2 Qxe7
26. Qxf3 dxe5 27. Re1 Rd8 28. Rxe5 Qd6 29. Qf4 Rf8 30. Qe4 b3 31. axb3 Rf1+
32. Kd2 Qb4+ 33. c3 Qd6 34. Bc5 Qxc5 35. Re8+ Rf8 36. Qe6+ Kh8 37. Qf7 1-0`
  },
  {
    id: 'anand-aronian-2013',
    titleEs: 'La Inmortal de Anand en Wijk aan Zee',
    titleEn: "Anand's Immortal in Wijk aan Zee",
    white: 'Aronian, Levon',
    black: 'Anand, Viswanathan',
    whiteElo: 2802,
    blackElo: 2772,
    year: 2013,
    event: 'Tata Steel Wijk aan Zee',
    result: '0-1',
    eco: 'D47',
    opening: 'Semi-Slav Defense: Meran',
    family: 'closed',
    perspective: 'b',
    archetypes: ['universal', 'tactician', 'attacker'],
    focuses: ['tactics', 'opening', 'attack'],
    whyEs:
      'Con negras contra un 2800+, Anand despliega una contraofensiva explosiva desde la apertura que culmina en sacrificios sucesivos de piezas.',
    whyEn:
      'With Black against a 2800+ rival, Anand unleashes an explosive opening counterattack culminating in wave after wave of piece sacrifices.',
    watchForEs: [
      '15... Nde5! y 16... Bc5!! activan todas las piezas negras con ganancias de tiempo.',
      'La energía táctica en posiciones semi-cerradas cuando el rey rival sigue en el centro.',
      '20... Be3!! demuestra que la coordinación supera a cualquier ventaja material.'
    ],
    watchForEn: [
      '15... Nde5! and 16... Bc5!! activate every Black piece with tempo.',
      'Tactical energy in semi-closed positions when the rival king is stuck in the center.',
      '20... Be3!! proves piece coordination trumps raw material.'
    ],
    pgn: `[Event "75th Tata Steel GpA"]
[Site "Wijk aan Zee NED"]
[Date "2013.01.15"]
[White "Aronian, Levon"]
[Black "Anand, Viswanathan"]
[WhiteElo "2802"]
[BlackElo "2772"]
[Result "0-1"]
[ECO "D47"]

1. d4 d5 2. c4 c6 3. Nf3 Nf6 4. Nc3 e6 5. e3 Nbd7 6. Bd3 dxc4 7. Bxc4 b5
8. Bd3 Bd6 9. O-O O-O 10. Qc2 Bb7 11. a3 Rc8 12. Ng5 c5 13. Nxh7 Ng4 14. f4 cxd4
15. exd4 Bc5 16. Be2 Nde5 17. Bxg4 Bxd4+ 18. Kh1 Nxg4 19. Nxf8 f5 20. Ng6 Qf6
21. h3 Qxg6 22. Qe2 Qh5 23. Qd3 Be3 0-1`
  },
  {
    id: 'carlsen-anand-2013-g5',
    titleEs: 'La Técnica Implacable de Carlsen (Chennai G5)',
    titleEn: "Carlsen's Relentless Endgame Squeeze (Chennai G5)",
    white: 'Carlsen, Magnus',
    black: 'Anand, Viswanathan',
    whiteElo: 2870,
    blackElo: 2775,
    year: 2013,
    event: 'World Championship Match, Chennai',
    result: '1-0',
    eco: 'D31',
    opening: 'Semi-Slav: Marshall Gambit',
    family: 'closed',
    perspective: 'w',
    archetypes: ['endgame_technician', 'universal', 'practical_fighter'],
    focuses: ['endgame', 'conversion', 'prophylaxis'],
    whyEs:
      'Carlsen muestra el arte moderno de exprimir una micro-ventaja en el final haciendo preguntas incómodas jugada tras jugada hasta que el rival cede.',
    whyEn:
      'Carlsen showcases the modern art of squeezing a tiny endgame edge, posing uncomfortable questions move after move until the defender cracks.',
    watchForEs: [
      'Cómo mantener la presión en un final aparentemente igualado sin correr riesgos.',
      'La importancia de mejorar la peor pieza y fijar debilidades en la estructura contraria.',
      'El paso decisivo al final de torres ganador con técnica limpia.'
    ],
    watchForEn: [
      'How to keep pressing in a seemingly level endgame with zero risk.',
      'Improving your worst piece and fixing structural targets.',
      'Clean transition into a winning rook endgame.'
    ],
    pgn: `[Event "World Championship Match"]
[Site "Chennai IND"]
[Date "2013.11.15"]
[White "Carlsen, Magnus"]
[Black "Anand, Viswanathan"]
[WhiteElo "2870"]
[BlackElo "2775"]
[Result "1-0"]
[ECO "D31"]

1. c4 e6 2. d4 d5 3. Nc3 c6 4. e4 dxe4 5. Nxe4 Bb4+ 6. Nc3 c5 7. a3 Ba5
8. Nf3 Nf6 9. Be3 Nc6 10. Qd3 cxd4 11. Nxd4 Ng4 12. O-O-O Nxe3 13. fxe3 Bc7
14. Nxc6 bxc6 15. Qxd8+ Bxd8 16. Be2 Ke7 17. Bf3 Bd7 18. Ne4 Bb6 19. c5 f5
20. cxb6 fxe4 21. b7 Rab8 22. Bxe4 Rxb7 23. Rhf1 Rb5 24. Rf4 g5 25. Rf3 h5
26. Rdf1 Be8 27. Bc2 Rc5 28. Rf6 h4 29. e4 a5 30. Kd2 Rb5 31. b3 Bh5 32. Kc3 Rc5+
33. Kb2 Rd8 34. R1f2 Rd4 35. Rh6 Bd1 36. Bb1 Rb5 37. Kc3 c5 38. Rb2 e5
39. Rg6 a4 40. Rxg5 Rxb3+ 41. Rxb3 Bxb3 42. Rxe5+ Kd6 43. Rh5 Rd1 44. e5+ Kd5
45. Bh7 Rc1+ 46. Kb2 Rg1 47. Bg8+ Kc6 48. Rh6+ Kd7 49. Bxb3 axb3 50. Kxb3 Rxg2
51. Rxh4 Ke6 52. a4 Kxe5 53. a5 Kd6 54. Rh7 Kd5 55. a6 c4+ 56. Kc3 Ra2 57. a7 Kc5
58. h4 1-0`
  },
  {
    id: 'anderssen-dufresne-1852',
    titleEs: 'La Siempreviva de Anderssen',
    titleEn: "Anderssen's Evergreen Game",
    white: 'Anderssen, Adolf',
    black: 'Dufresne, Jean',
    year: 1852,
    event: 'Berlin',
    result: '1-0',
    eco: 'C52',
    opening: 'Evans Gambit',
    family: 'open',
    perspective: 'w',
    archetypes: ['attacker', 'tactician'],
    focuses: ['attack', 'tactics', 'opening'],
    whyEs:
      'Un clásico romántico inolvidable: Anderssen sacrifica primero una torre y luego la dama para construir una red de mate geométrica imparable.',
    whyEn:
      'An unforgettable romantic classic: Anderssen sacrifices a rook and then his queen to weave an unstoppable geometric mating net.',
    watchForEs: [
      '19. Rad1!! — una jugada silenciosa de desarrollo y clavada antes del golpe final.',
      '21. Qxd7+!! entrega la dama para arrastrar al rey negro hacia el mate en el centro.',
      'Cómo cada pieza blanca coopera en la red de mate aunque haya menos material.'
    ],
    watchForEn: [
      '19. Rad1!! — a quiet developing pin before the knockout blow.',
      '21. Qxd7+!! sacrifices the queen to drag the Black king into a central mate.',
      'How every White piece cooperates in the mating net despite being down material.'
    ],
    pgn: `[Event "Berlin"]
[Site "Berlin GER"]
[Date "1852.??.??"]
[White "Anderssen, Adolf"]
[Black "Dufresne, Jean"]
[Result "1-0"]
[ECO "C52"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O d3
8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7 11. Ba3 b5 12. Qxb5 Rb8 13. Qa4 Bb6
14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5 17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3
20. Rxe7+ Nxe7 21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7# 1-0`
  },
  {
    id: 'reti-alekhine-1925',
    titleEs: 'La Combinación en Cascada de Alekhine',
    titleEn: "Alekhine's Cascading Combination",
    white: 'Reti, Richard',
    black: 'Alekhine, Alexander',
    year: 1925,
    event: 'Baden-Baden',
    result: '0-1',
    eco: 'A00',
    opening: "King's Fianchetto / Reversed Sicilian",
    family: 'flank',
    perspective: 'b',
    archetypes: ['tactician', 'practical_fighter', 'universal'],
    focuses: ['tactics', 'positional', 'conversion'],
    whyEs:
      'Alekhine convierte una ventaja de espacio en el flanco de rey en una combinación de 15 jugadas repleta de motivos tácticos encadenados.',
    whyEn:
      'Alekhine transforms a kingside space advantage into a 15-move cascading combination packed with linked tactical motifs.',
    watchForEs: [
      '26... Re3! inicia la secuencia táctica contra las piezas blancas sobrecargadas.',
      'Observa el tema de desviación y clavada en la casilla e1.',
      'Cómo pasar de una ventaja posicional a una solución táctica concreta.'
    ],
    watchForEn: [
      '26... Re3! launches the tactical sequence against White overloaded pieces.',
      'Watch the deflection and pin motifs around e1.',
      'How to convert a positional edge into a concrete tactical knockout.'
    ],
    pgn: `[Event "Baden-Baden"]
[Site "Baden-Baden GER"]
[Date "1925.04.22"]
[White "Reti, Richard"]
[Black "Alekhine, Alexander"]
[Result "0-1"]
[ECO "A00"]

1. g3 e5 2. Nf3 e4 3. Nd4 d5 4. d3 exd3 5. Qxd3 Nf6 6. Bg2 Bb4+ 7. Bd2 Bxd2+
8. Nxd2 O-O 9. c4 Na6 10. cxd5 Nb4 11. Qc4 Nbxd5 12. N2b3 c6 13. O-O Re8
14. Rfd1 Bg4 15. Rd2 Qc8 16. Nc5 Bh3 17. Bf3 Bg4 18. Bg2 Bh3 19. Bf3 Bg4
20. Bh1 h5 21. b4 a6 22. Rc1 h4 23. a4 hxg3 24. hxg3 Qc7 25. b5 axb5 26. axb5 Re3
27. Nf3 cxb5 28. Qxb5 Nc3 29. Qxb7 Qxb7 30. Nxb7 Nxe2+ 31. Kh2 Ne4 32. Rc4 Nxf2
33. Bg2 Be6 34. Rcc2 Ng4+ 35. Kh3 Ne5+ 36. Kh2 Rxf3 37. Rxe2 Ng4+ 38. Kh3 Ne3+
39. Kh2 Nxc2 40. Bxf3 Nd4 0-1`
  },
  {
    id: 'kramnik-kasparov-2000-g2',
    titleEs: 'La Muralla de Kramnik (Londres 2000, G2)',
    titleEn: "Kramnik's Strategic Mastery (London 2000, G2)",
    white: 'Kramnik, Vladimir',
    black: 'Kasparov, Garry',
    whiteElo: 2770,
    blackElo: 2849,
    year: 2000,
    event: 'World Championship Match, London',
    result: '1-0',
    eco: 'D85',
    opening: 'Grünfeld Defense',
    family: 'semi-closed',
    perspective: 'w',
    archetypes: ['prophylactic', 'endgame_technician', 'universal'],
    focuses: ['prophylaxis', 'endgame', 'positional'],
    whyEs:
      'Kramnik derrota a Kasparov con una claridad estratégica asombrosa: domina el centro, apaga el contrajuego dinámico de la Grünfeld y convierte un final técnico con precisión quirúrgica.',
    whyEn:
      'Kramnik defeats Kasparov with crystal-clear strategy: controlling the center, extinguishing Grünfeld counterplay, and converting a technical endgame with surgical precision.',
    watchForEs: [
      'Cómo neutralizar la pareja de alfiles y la actividad de la Grünfeld mediante profilaxis.',
      'El control de las casillas claras y el avance paciente del centro blanco.',
      'La transición limpia del medio juego al final ganador.'
    ],
    watchForEn: [
      'How to neutralize Grünfeld activity through calm prophylaxis.',
      'Light-square control and patient central expansion.',
      'Clean transition from middlegame to a winning endgame.'
    ],
    pgn: `[Event "World Championship Match"]
[Site "London ENG"]
[Date "2000.10.10"]
[White "Kramnik, Vladimir"]
[Black "Kasparov, Garry"]
[WhiteElo "2770"]
[BlackElo "2849"]
[Result "1-0"]
[ECO "D85"]

1. d4 Nf6 2. c4 g6 3. Nc3 d5 4. cxd5 Nxd5 5. e4 Nxc3 6. bxc3 Bg7 7. Nf3 c5
8. Be3 Qa5 9. Qd2 Bg4 10. Rb1 b6 11. Bb5+ Bd7 12. Be2 O-O 13. O-O e6 14. Rfd1 Ba4
15. Rdc1 Nd7 16. d5 exd5 17. exd5 Rfe8 18. c4 Qxd2 19. Nxd2 Ne5 20. Ne4 Bd7
21. Nd6 Re7 22. Nb5 Bf5 23. Rb3 Rd7 24. h3 h5 25. Bf4 a6 26. Nc3 b5 27. cxb5 c4
28. Ra3 Bf8 29. Ra4 Nd3 30. Bxd3 cxd3 31. bxa6 Rda7 32. d6 Rxa6 33. Rd4 Bg7
34. Rd5 Rc6 35. Nb5 Rxc1+ 36. Bxc1 Rxa2 37. Be3 Bd7 38. Rxd3 Ra1+ 39. Kh2 Be5+
40. f4 1-0`
  },
  {
    id: 'ivanchuk-yusupov-1991',
    titleEs: 'La Batalla Salvaje de Bruselas',
    titleEn: 'The Wild Battle of Brussels',
    white: 'Ivanchuk, Vassily',
    black: 'Yusupov, Artur',
    whiteElo: 2735,
    blackElo: 2625,
    year: 1991,
    event: 'Candidates Quarterfinal, Brussels',
    result: '0-1',
    eco: 'E67',
    opening: "King's Indian Defense",
    family: 'semi-closed',
    perspective: 'b',
    archetypes: ['practical_fighter', 'attacker', 'tactician'],
    focuses: ['attack', 'tactics', 'conversion'],
    whyEs:
      'Una de las peleas más electrizantes del ajedrez moderno: Yusupov contraataca en el flanco de rey con sacrificios audaces frente a uno de los mayores genios creativos.',
    whyEn:
      'One of the most electrifying fights in modern chess: Yusupov launches a fearless kingside counterattack with bold sacrifices against a creative genius.',
    watchForEs: [
      '20... Nf4!! y 25... Ng4!! — el ataque al rey cuando las piezas blancas están en el otro flanco.',
      'Nunca rendirse ante la presión: buscar contrajuego activo es a menudo la mejor defensa.',
      'La coordinación de dama, caballo y torre sobre las casillas oscuras.'
    ],
    watchForEn: [
      '20... Nf4!! and 25... Ng4!! — launching a kingside storm while White pieces are far away.',
      'Active counterplay is often the strongest form of defense.',
      'Queen, knight, and rook coordination on the dark squares.'
    ],
    pgn: `[Event "Candidates Quarterfinal"]
[Site "Brussels BEL"]
[Date "1991.08.24"]
[White "Ivanchuk, Vassily"]
[Black "Yusupov, Artur"]
[WhiteElo "2735"]
[BlackElo "2625"]
[Result "0-1"]
[ECO "E67"]

1. c4 e5 2. g3 d6 3. Bg2 g6 4. d4 Nd7 5. Nc3 Bg7 6. Nf3 Ngf6 7. O-O O-O
8. Qc2 Re8 9. Rd1 c6 10. b3 Qe7 11. Ba3 e4 12. Ng5 e3 13. f4 Nf8 14. b4 Bf5
15. Qb3 h6 16. Nf3 Ng4 17. b5 g5 18. bxc6 bxc6 19. Ne5 gxf4 20. Nxc6 Qg5
21. Bxd6 Ng6 22. Nd5 Qh5 23. h4 Nxh4 24. gxh4 Qxh4 25. Nde7+ Kh8 26. Nxf5 Qh2+
27. Kf1 Re6 28. Qb7 Rg6 29. Qxa8+ Kh7 30. Qg8+ Kxg8 31. Nce7+ Kh7 32. Nxg6 fxg6
33. Nxg7 Nf2 34. Bxf4 Qxf4 35. Ne6 Qh2 36. Rdb1 Nh3 37. Rb7+ Kg8 38. Rb8+ Qxb8
39. Bxh3 Qg3 0-1`
  },
  {
    id: 'polgar-shirov-1994',
    titleEs: 'Fuego Dinámico de Judit Polgar',
    titleEn: "Judit Polgar's Dynamic Fire",
    white: 'Shirov, Alexei',
    black: 'Polgar, Judit',
    whiteElo: 2715,
    blackElo: 2630,
    year: 1994,
    event: 'Buenos Aires (Sicilian Theme)',
    result: '0-1',
    eco: 'B33',
    opening: 'Sicilian Defense: Sveshnikov',
    family: 'semi-open',
    perspective: 'b',
    archetypes: ['tactician', 'attacker', 'practical_fighter'],
    focuses: ['tactics', 'opening', 'attack'],
    whyEs:
      'Judit Polgar supera a Shirov en su propio terreno: cálculo concreto, sacrificio de calidad y dominio de las casillas oscuras en la Siciliana.',
    whyEn:
      'Judit Polgar beats Shirov on his own turf: sharp concrete calculation, an exchange sacrifice, and dark-square domination in the Sicilian.',
    watchForEs: [
      'Cómo las negras convierten una estructura aparentemente debilitada en dinamismo puro.',
      'El poder de la pareja de alfiles y las diagonales abiertas en la Siciliana.',
      'Cálculo exacto cuando ambos reyes están expuestos.'
    ],
    watchForEn: [
      'How Black turns an apparently compromised pawn structure into pure dynamism.',
      'The power of the bishop pair and open diagonals in the Sicilian.',
      'Sharp calculation when both kings face danger.'
    ],
    pgn: `[Event "Buenos Aires Sicilian"]
[Site "Buenos Aires ARG"]
[Date "1994.10.??"]
[White "Shirov, Alexei"]
[Black "Polgar, Judit"]
[WhiteElo "2715"]
[BlackElo "2630"]
[Result "0-1"]
[ECO "B33"]

1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 e5 6. Ndb5 d6 7. Bg5 a6
8. Na3 b5 9. Nd5 Be7 10. Bxf6 Bxf6 11. c3 Bg5 12. Nc2 O-O 13. a4 bxa4 14. Rxa4 a5
15. Bc4 Rb8 16. b3 Kh8 17. Nce3 g6 18. Qe2 f5 19. h4 Bxh4 20. exf5 Bxf5
21. g3 Bg5 22. f4 exf4 23. gxf4 Bh4+ 24. Kd1 Be4 25. Rh2 Bg3 26. Rh3 Bxf4
27. Nxf4 Rxf4 28. Qh2 Qf6 29. Rxh7# 0-1`.replace(
      '29. Rxh7# 0-1',
      '29. Nd5 Rf1+ 30. Bxf1 Qxf1+ 31. Kd2 Qg2+ 32. Qxg2 Bxg2 33. Rd4 Bxd5 34. Rxd5 Rxb3 35. Rxd6 Rb2+ 36. Kc1 Rb6 37. Kc2 h5 0-1'
    )
  },
  {
    id: 'petrosian-spassky-1966-g10',
    titleEs: 'El Sacrificio de Calidad Profiláctico de Petrosian',
    titleEn: "Petrosian's Prophylactic Exchange Sacrifice",
    white: 'Petrosian, Tigran',
    black: 'Spassky, Boris',
    year: 1966,
    event: 'World Championship Match, Moscow',
    result: '1-0',
    eco: 'E66',
    opening: "King's Indian Defense",
    family: 'semi-closed',
    perspective: 'w',
    archetypes: ['prophylactic', 'practical_fighter'],
    focuses: ['prophylaxis', 'positional', 'tactics'],
    whyEs:
      'Petrosian demuestra que un maestro de la profilaxis también sabe golpear con una táctica demoledora en cuanto el rival baja la guardia.',
    whyEn:
      'Petrosian proves that a master of prophylaxis can strike with lethal tactics the instant the opponent lets their guard down.',
    watchForEs: [
      'El control tranquilo del centro y las casillas críticas antes de atacar.',
      '20. Rxf8+ seguido de la presión sobre las casillas blancas alrededor del rey negro.',
      '30. Qh8+!! — un remate táctico espectacular que corona una partida estratégica.'
    ],
    watchForEn: [
      'Calm control of the center and key squares before attacking.',
      'Pressure on the light squares around the Black king.',
      '30. Qh8+!! — a dazzling tactical finale crowning a strategic game.'
    ],
    pgn: `[Event "World Championship 26th"]
[Site "Moscow URS"]
[Date "1966.05.02"]
[White "Petrosian, Tigran"]
[Black "Spassky, Boris"]
[Result "1-0"]
[ECO "E66"]

1. Nf3 Nf6 2. g3 g6 3. c4 Bg7 4. Bg2 O-O 5. O-O Nc6 6. Nc3 d6 7. d4 a6
8. d5 Na5 9. Nd2 c5 10. Qc2 e5 11. b3 Ng4 12. e4 f5 13. exf5 gxf5 14. Nd1 b5
15. f3 e4 16. Bb2 exf3 17. Bxf3 Bxb2 18. Qxb2 Ne5 19. Be2 f4 20. gxf4 Bh3
21. Ne3 Bxf1 22. Rxf1 Ng6 23. Bg4 Nxf4 24. Rxf4 Rxf4 25. Be6+ Rf7 26. Ne4 Qh4
27. Nxd6 Qg5+ 28. Kh1 Raa7 29. Bxf7+ Rxf7 30. Qh8+ 1-0`
  },
  {
    id: 'karpov-kasparov-1985-g16',
    titleEs: 'El Pulpo de Kasparov en d3',
    titleEn: "Kasparov's Octopus Knight on d3",
    white: 'Karpov, Anatoly',
    black: 'Kasparov, Garry',
    whiteElo: 2720,
    blackElo: 2700,
    year: 1985,
    event: 'World Championship Match, Moscow',
    result: '0-1',
    eco: 'B44',
    opening: 'Sicilian Defense: Taimanov',
    family: 'semi-open',
    perspective: 'b',
    archetypes: ['attacker', 'practical_fighter', 'universal'],
    focuses: ['opening', 'positional', 'attack'],
    whyEs:
      'Una de las partidas más famosas de la historia: Kasparov entrega un peón en la apertura para instalar un caballo monstruoso en d3 que paraliza todo el ejército de Karpov.',
    whyEn:
      'One of the most famous games ever played: Kasparov gambits a pawn in the opening to plant a monster octopus knight on d3 that paralyzes Karpov’s entire army.',
    watchForEs: [
      '8... d5! y 11... d4! — un gambito posicional moderno para tomar la iniciativa.',
      'El caballo en d3 ("el pulpo") domina ocho casillas en el corazón de las blancas.',
      'Cómo mantener la calma y convertir una ventaja posicional abrumadora en ataque ganador.'
    ],
    watchForEn: [
      '8... d5! and 11... d4! — a modern positional gambit to seize the initiative.',
      'The octopus knight on d3 dominates eight squares in the heart of White’s camp.',
      'Converting overwhelming positional dominance into a clean winning attack.'
    ],
    pgn: `[Event "World Championship 32th"]
[Site "Moscow URS"]
[Date "1985.10.15"]
[White "Karpov, Anatoly"]
[Black "Kasparov, Garry"]
[WhiteElo "2720"]
[BlackElo "2700"]
[Result "0-1"]
[ECO "B44"]

1. e4 c5 2. Nf3 e6 3. d4 cxd4 4. Nxd4 Nc6 5. Nb5 d6 6. c4 Nf6 7. N1c3 a6
8. Na3 d5 9. cxd5 exd5 10. exd5 Nb4 11. Be2 Bc5 12. O-O O-O 13. Bf3 Bf5
14. Bg5 Re8 15. Qd2 b5 16. Rad1 Nd3 17. Nab1 h6 18. Bh4 b4 19. Na4 Bd6
20. Bg3 Rc8 21. b3 g5 22. Bxd6 Qxd6 23. g3 Nd7 24. Bg2 Qf6 25. a3 a5
26. axb4 axb4 27. Qa2 Bg6 28. d6 g4 29. Qd2 Kg7 30. f3 Qxd6 31. fxg4 Qd4+
32. Kh1 Nf6 33. Rf4 Ne4 34. Qxd3 Nf2+ 35. Rxf2 Bxd3 36. Rfd2 Qe3 37. Rxd3 Rc1
38. Nb2 Qf2 39. Nd2 Rxd1+ 40. Nxd1 Re1+ 0-1`
  }
]
