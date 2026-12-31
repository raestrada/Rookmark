# Metodología de Análisis: Stockfish (Capa 1) × Maia-3 (Capa 2)

Este documento resume la base teórica, las fórmulas exactas y los criterios pedagógicos que utiliza el skill `rookmark-coach-dossier` (alineados con `src/engine/humanLens.ts` y `src/engine/strengthModel.ts` en Rookmark).

---

## 1. Por qué Stockfish solo distorsiona el diagnóstico en formación

Las métricas clásicas de motor fueron diseñadas para comparar jugadores consolidados o detectar irregularidades, pero tienen tres puntos ciegos graves en niños y jugadores en desarrollo:

1. **La paradoja _Jekyll & Hyde_ del ACPL medio (Regan; Guid & Bratko; análisis por cuantiles):**
   Dos jugadores con el mismo `ACPL` pueden ser opuestos:
   - _Jugador plano/pasivo:_ comete pequeñas imprecisiones constantes sin plan ni iniciativa.
   - _Jugador creativo/en formación:_ juega ~85% de la partida con planes activos y gran limpieza (`0–15 cp`), pero sufre 1 o 2 desconexiones tácticas aisladas (`-500 a -900 cp`) que arruinan la media aritmética.
2. **Colapso de la media armónica en la precisión Lichess:**
   La fórmula oficial combina `50%` media ponderada por volatilidad y `50%` **media armónica** (`1 / max(1, acc)`). Si un jugador construye ventaja real (`+4.6`) y comete un único blunder grave (`-68% Win%`), la media armónica hunde la precisión de toda la partida; en cambio, quien juega pasivamente estando perdido sufre menos caída porcentual.
3. **Asumir un rival perfecto e ignorar la belleza posicional:**
   Stockfish castiga opciones prácticas que resultan muy difíciles de defender para humanos y no etiqueta jugadas posicionales o profilácticas «maduras» cuando existe una alternativa igualmente aceptable para el módulo.

---

## 2. Referencias académicas

- **Maia-1** — McIlroy-Young, Sen, Kleinberg, Anderson (_KDD 2020_, _"Aligning Superhuman AI with Human Behavior: Chess as a Model System"_): redes separadas por tramos `1100–1900` Elo entrenadas en partidas humanas reales de Lichess.
- **Maia-2** — Tang, Jiao, McIlroy-Young, Kleinberg, Sen, Anderson (_NeurIPS 2024_, _"Maia-2: A Unified Model for Human-AI Alignment in Chess"_): arquitectura unificada con _skill-aware attention_ para modelar trayectorias continuas de habilidad.
- **Maia-3 / Chessformer** — Monroe, Eilender, Chalmers, Tang, Anderson (_ICLR 2026_, _"Chessformer: A Unified Architecture for Chess Modeling"_): Transformer con _Geometric Attention Bias_ entrenado continuamente desde **`600` hasta `2600` Elo** (Lichess Blitz).
- **Estilometría y firma individual** — McIlroy-Young et al. (_NeurIPS 2021_, _"Detecting Individual Decision-Making Style"_).
- **Cuantiles de pérdida y rendimiento intrínseco** — Kenneth Regan (_Intrinsic Performance Ratings_) y Matej Guid & Ivan Bratko.
- **Estética computacional** — Azlan Iqbal & Matej Guid (_Chesthetica_): belleza modelada como **corrección objetiva + paradoja/sorpresa + economía** relativa a la expectativa humana.

---

## 3. Fórmulas exactas de la Capa 1 (Stockfish / Proceso Competitivo)

Calculadas de forma instantánea sobre los análisis Stockfish almacenados en `game_analyses`:

- **Curva base Stockfish OTB (Rookmark / Paper 01 Ec. 3, `src/engine/strengthModel.ts`):**
  $$\text{Elo}_{\text{SF}}(\text{ACPL}) = \text{clamp}\big(\text{round}_5(4237.82 - 659.03 \ln(\max(3, \text{ACPL}))),\; 600,\; 2900\big)$$
- **Limpieza base (`Trim85 ACPL`):** media de los `⌊0.85·N⌋` errores en centipeones más bajos de cada partida (o `⌈0.85·N⌉` si `N < 7`). _Matiz empírico (Paper 01):_ la brecha entre `Trim85` y `ACPL` refleja principalmente **fuerza de juego y varianza de cola** (concentración Pareto-like de blunders), no la edad de manera aislada; no atribuir el efecto únicamente a la edad.
- **Impuesto de cola (`BlunderTax`):** `ACPL medio − Trim85 ACPL` (cuántos centipeones pierde por el peor 15% de desconexiones).
- **Techo calibrado Stockfish (`sfCeilingElo`):**
  Los jugadores consolidados de baja varianza promedian `ACPL ≈ 2.45 × Trim85`. Se escala antes de aplicar la curva para evitar inflar el rating:
  $$\text{Elo}_{\text{Techo SF}} = \text{Elo}_{\text{SF}}(2.45 \times \text{Trim85 ACPL})$$
- **Precisión robusta (`robustAccuracy85`):** fórmula Lichess aplicada tras excluir el peor 15% de caídas `winPercentDrop`, mostrando el nivel real de precisión sin el castigo extremo de una sola colgada.
- **Generación de ventaja vs. Conversión:**
  - _Ventaja lograda:_ partida donde el jugador alcanzó `≥ +150 cp` a partir de `ply >= 8`.
  - _Conversión:_ porcentaje de victorias entre las partidas con ventaja lograda.
  - _Partida escapada:_ alcanzó `≥ +200 cp` y terminó en tablas o derrota.
- **Anatomía de blunders:** clasificación de cada jugada `blunder` por fase (`opening`, `middlegame`, `endgame`) y por estado previo del marcador desde la perspectiva del jugador (`winning`: `≥ +150 cp`, `equal`: `-120..+149 cp`, `losing`: `< -120 cp`).

---

## 4. Fórmulas exactas de la Capa 2 (Lente Humano Maia-3 ONNX)

Ejecutada en batch con `maia3_simplified.onnx` (reutilizando `analysis.humanLens` si ya está cacheado en SQLite por Rookmark `v0.26.0+`). Se evalúan todas las jugadas elegibles (`ply >= 7` / fuera de apertura de libro) donde haya `≥ 2` jugadas legales.

### 4.1 Grilla y estimación MAP de Elo Humano

- Grilla de evaluación: `ELO_GRID = [800, 1200, 1600, 2000, 2450]` (escala Lichess Blitz).
- Piso robusto de probabilidad: `ε = 0.008` (evita que un único movimiento atípico domine la suma logarítmica).
- Verosimilitud logarítmica con prior gaussiano suave (`μ = 1600`, `σ = 340`):
  $$\text{post}(r_k) = \sum_{i} \log\max\!\big(0.008,\; P_{\text{Maia}}(a_i \mid s_i, r_k, r_k)\big) - \frac{1}{2}\left(\frac{r_k - 1600}{340}\right)^2$$
- El pico continuo se obtiene por **interpolación parabólica de Lagrange** sobre los 3 puntos alrededor del máximo.
- **Techo Humano P85 (`maiaCeilingBlitzElo`):** mismo estimador MAP aplicado sobre el 85% de jugadas con menor `winPercentDrop` en Stockfish.

### 4.2 Conversión Blitz → OTB Clásico y detección de saturación

Maia-3 está entrenada en **Lichess Blitz**, por lo que en partidas clásicas OTB un jugador piensa mucho más tiempo que en 3+2. Conversión calibrada:

- **Clásico OTB (`standard`):** `clamp(round₅(760 + 0.76 × (r_Maia − 800)), 650, 2000)`
- **Rápido (`rapid`):** `clamp(round₅(700 + 0.78 × (r_Maia − 800)), 650, 2150)`
- **Blitz (`blitz`):** `clamp(round₅(r_Maia − 195), 650, 2350)`
- **Umbral de saturación:** `r_Maia ≥ 2360` (típico de jugadores `1800+` FIDE en ritmo clásico). En ese caso el informe debe indicar explícitamente _"Saturado (>1800 OTB)"_ y apoyarse en Stockfish P85 + etiquetas de jugadas.

### 4.3 Etiquetas por jugada (`Maia-3 × Stockfish`)

- **`✦ Madura` (`mature`):** `winPercentDrop ≤ 3.0%`, `|scoreBeforeWhite| < 500`, `P(2450) ≥ 0.18` y `P(2450) / max(0.008, P(1200)) ≥ 2.2`. Jugada aprobada por Stockfish que un jugador fuerte elige mucho más seguido que un jugador de club.
- **`◆ Creativa` (`creative`):** `winPercentDrop ≤ 2.0%`, `|scoreBeforeWhite| < 450` y `P(1200) ≤ 0.06`. Sorpresa sana (estilo Iqbal): idea oculta para la mayoría de humanos de nivel básico/intermedio aunque no exista sacrificio material.
- **`▲ Veneno práctico` (`venom`):** `winPercentDrop ≤ 6.0%`, `|scoreBeforeWhite| < 400` y `practicalVenom ≥ +12.0%`. En `humanLens.ts` y en el **Paper 01**, la formulación validada es la **versión simétrica por par de Elo (`V_prac^sym`)**:
  $$\text{practicalVenom} = \big(100 \times (1 - E_{\text{Maia}(r_{\text{rival}},\, r_{\text{jugador}})}[\text{rival en fenAfter}])\big) - \text{Win\%}_{\text{SF}}^{\text{jugador}}(\text{fenAfter})$$
  (El extractor local usa `r = 1600` únicamente como fallback cuando `game_analyses` no trae `humanLens` cacheado.)
  _Nota de implementación:_ la cabeza de valor de `maia3_simplified.onnx` siempre devuelve `[loss, draw, win]` desde la perspectiva del **bando al que le toca mover** (`fenAfter` siempre es turno del rival).

---

## 5. Principios pedagógicos para redactar el dossier

1. **Separar proceso de resultado:** rescatar siempre primero las fortalezas y joyas reales (incluyendo partidas empatadas o perdidas) antes de abordar los blunders.
2. **Distinguir los modos competitivos:** contrastar cómo juega contra pares de su edad (donde suele aparecer ventaja temprana y riesgo de relajación) frente a torneos exigentes o clasificatorios (donde la concentración suele subir y pesan más las transiciones de apertura a medio juego).
3. **Respetar el estilo natural:** el objetivo nunca es volver pasivo a un jugador creativo, sino añadir un «freno de mano» profiláctico con ventaja y una micro-rutina anti-colgada de 10 segundos en medio juego.
4. **Privacidad y anonimato:** usar `cohortBenchmark` como referencia agregada y anónima; **nunca incluir nombres de otros menores** dentro del informe.
5. **Puente accionable con entrenamiento (`/training` y `/exercises`):** en la hoja de ruta (página 3), traducir las debilidades detectadas en **temas concretos de sparring** (apertura por color, fase crítica, conversión o defensa bajo presión) y sugerir el rango de **Elo de clon en Zona de Desarrollo Próximo (ZPD)** alineado con `src/engine/weaknessTrainer.ts`: `learningElo = round₂₅(Elo + 75)` (o `Elo − 50` si el score en esa debilidad es `< 30%`) y `challengeElo` con tope en `Elo + 180`. _Nota:_ no incluir arquetipos heurísticos ni tasas `Book24` como afirmaciones diagnósticas principales en el dossier.
