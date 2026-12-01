import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource-variable/archivo/wdth-italic.css'
import '@fontsource-variable/martian-mono/wdth.css'
import './index.css'
import './activity.css'
import './dex.css'
import './exchange.css'
import './polish.css'
import './wallet.css'
import './swap-card.css'
import './landing.css'
import './app.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
