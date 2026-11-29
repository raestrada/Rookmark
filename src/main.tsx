import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/manrope'
import '@fontsource-variable/fraunces'
import './styles/index.css'
import { App } from './App'
import { applyForceTablet, readForceTablet } from './lib/viewMode'

applyForceTablet(readForceTablet())

registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
