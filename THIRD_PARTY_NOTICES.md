# Third-party notices

Rookmark includes or links the following open-source components. Their licenses apply to those components independently of Rookmark's AGPL-3.0-or-later license.

| Component | Version | License | Source |
|---|---|---|---|
| Stockfish 19 Lite WASM | 19 (`stockfish-19-lite-single.wasm`, 1,845,971 B; SHA-256 `EE4F115B…F096DE`) | GPL-3.0-or-later | https://github.com/nmrugg/stockfish.js (Stockfish engine: https://github.com/official-stockfish/Stockfish) |
| Maia-3 Simplified ONNX | `maia3-simplified-v1` (45,683,801 B; SHA-256 `47172964…8624B`) | `maia-platform-frontend` code: GPL-3.0; Maia-3 ONNX weights: subject to upstream CSSLab terms (see repository) | https://github.com/CSSLab/maia-platform-frontend |
| chess.js | 1.4.0 | BSD-2-Clause | https://github.com/jhlywa/chess.js |
| sql.js | 1.17.0 | MIT | https://github.com/sql-js/sql.js |
| SQLite | via sql.js | Public Domain | https://sqlite.org |
| SheetJS Community Edition (`xlsx`) | 0.20.3 | Apache-2.0 | https://github.com/SheetJS/sheetjs |
| React / React DOM | 19.3.1 | MIT | https://github.com/facebook/react |
| React Router | 7.18.7 | MIT | https://github.com/remix-run/react-router |
| React Intl / FormatJS | 12.2.3 | BSD-3-Clause | https://github.com/formatjs/formatjs |
| Vite | 8.4.1 | MIT | https://github.com/vitejs/vite |
| Vite PWA | 2.0.0 | MIT | https://github.com/vite-pwa/vite-plugin-pwa |
| Workbox | via vite-plugin-pwa | MIT | https://github.com/GoogleChrome/workbox |
| Lucide | 1.88.0 | ISC | https://github.com/lucide-icons/lucide |
| cburnett chess pieces | Lichess set | CC BY-SA 3.0 | https://github.com/lichess-org/lila/tree/master/public/piece/cburnett |
| Manrope Variable | 5.3.0 | OFL-1.1 | https://github.com/sharanda/manrope |
| Fraunces Variable | 5.3.0 | OFL-1.1 | https://github.com/undercasetype/Fraunces |

## Stockfish & Maia-3

Rookmark distributes a Stockfish 19 Lite WASM/JS build (`stockfish-19-lite-single.wasm`: 1,845,971 bytes, SHA-256 `EE4F115BDB2D32CADF96CADA104A05B5EC257D7AD6F57582190B49BC71F096DE`; `stockfish-19-lite-single.js`: 28,230 bytes, SHA-256 `CCB130D7FF29408531C47D859A49F91D59D4F482D05A53EB1A3231A4F624C91A`; `id name Stockfish 19 Lite WASM`, supporting `UCI_ShowWDL`). At runtime, the browser optionally fetches the Maia-3 ONNX checkpoint (`maia3_simplified.onnx`, 45,683,801 bytes, SHA-256 `47172964FECDC8EE8018E15059DC679BAEF550766BC7ADACEC227ADA1288624B`) from `https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/main/public/maia3/maia3_simplified.onnx` and caches it locally in IndexedDB. The surrounding worker wrappers and interface are part of Rookmark. The Maia-3 ONNX checkpoint is not redistributed by Rookmark; the application downloads it as an opt-in asset from the upstream URL above and caches it locally, and users must comply with the upstream CSSLab repository terms for the weights.

Stockfish is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

Stockfish is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

The complete Rookmark source is published in this repository. The distributed JS/WASM wrapper (`stockfish-19-lite-single.js`, declaring "Stockfish.js 19 (c) 2026, Chess.com, LLC", https://github.com/nmrugg/stockfish.js, GPLv3) is based on Stockfish and the NNUE network by Chris Bao; its corresponding source and build instructions are available at https://github.com/nmrugg/stockfish.js and https://github.com/official-stockfish/Stockfish.

Stockfish is GPLv3-or-later. The AGPL-3.0-or-later license of Rookmark is compatible with it under GPLv3 section 13.

## Chess piece artwork

The SVG pieces in `public/pieces/` are the cburnett set created by **Colin M. L. Burnett**, sourced from the Lichess open-source repository and reused from the Martina project. They are distributed under **Creative Commons Attribution-ShareAlike 3.0 Unported**. They are unmodified apart from being copied into this application. Attribution is retained here and in `public/pieces/LICENSE.md`.

## Generated artwork

The Rookmark name, brand mark and hero artwork in `art-source/` and the optimized variants in `public/` were created for this project using the Antigravity CLI image-generation workflow. They are distributed with the project under AGPL-3.0-or-later alongside the application code.
