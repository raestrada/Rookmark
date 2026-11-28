import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  build: {
    chunkSizeWarningLimit: 650
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*', 'art/*', 'engine/*.wasm'],
      manifest: {
        name: 'Rookmark',
        short_name: 'Rookmark',
        description: 'Your chess. Bookmarked. A private, local-first tournament companion.',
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
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm}']
      }
    })
  ]
})
