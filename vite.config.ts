import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string }
let commitSha = 'dev'
try {
  commitSha =
    execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim() || 'dev'
} catch {
  commitSha = 'dev'
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '0.2.0'),
    __APP_COMMIT__: JSON.stringify(commitSha)
  },
  build: {
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/react-router')
          ) {
            return 'react-vendor'
          }
          if (id.includes('node_modules/react-intl') || id.includes('node_modules/@formatjs')) {
            return 'intl-vendor'
          }
          if (id.includes('node_modules/chess.js')) {
            return 'chess-vendor'
          }
          return undefined
        }
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'icons/favicon-32.png',
        'icons/rookmark-192.png',
        'icons/rookmark-512.png',
        'icons/rookmark-mark.png'
      ],
      manifest: {
        name: 'Rookmark — Maia Clone Simulator, Swiss Predictor & Stockfish AI',
        short_name: 'Rookmark',
        description:
          'Local-first chess workbench: Maia ONNX live clone match simulator & Play vs Clone, Swiss tournament Monte Carlo predictor, batch Stockfish WASM PGN analyzer, SRS Mistake Trainer, FIDE/Lichess/Chess.com sync, and SQL+Stockfish AI assistant.',
        theme_color: '#112a24',
        background_color: '#f5f0e3',
        display: 'standalone',
        start_url: './',
        icons: [
          { src: 'icons/rookmark-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/rookmark-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,svg}', '**/sql-wasm*.wasm'],
        globIgnores: [
          '**/engine/**',
          '**/spreadsheet-*.js',
          '**/xlsx-*.js',
          '**/art/showcase/**',
          'icons/**',
          'chess-results-viewer/**',
          'swiss-tournament-simulator/**',
          'stockfish-pgn-analyzer/**',
          'maia-chess-clone/**',
          'es/**',
          'guides.css'
        ],
        runtimeCaching: [
          {
            urlPattern: /engine\/.*\.(?:js|wasm)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'rookmark-engines',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 90 }
            }
          },
          {
            urlPattern: /assets\/(?:spreadsheet-|xlsx-|[a-z]{2}(?:-[A-Za-z]+)?-).*\.js$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'rookmark-lazy-chunks',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 90 }
            }
          },
          {
            urlPattern: /\.(?:woff2|webp|png)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'rookmark-media-fonts',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 90 }
            }
          }
        ]
      }
    })
  ]
})
