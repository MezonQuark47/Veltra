import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource-variable/martian-mono/wdth.css'
import './ui.css'
import App from './App.tsx'

// opened as its own window (approvals, first run) rather than the toolbar popup
if (window.innerWidth > 420 || location.hash.startsWith('#/approve') || location.hash.startsWith('#/welcome')) document.body.classList.add('window')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
