// The UI's only way to the wallet: messages to the service worker. The UI
// never holds the key; it sends the passphrase to the worker to unlock and
// gets back state.
//
// Outside the extension (the Vite dev server, for designing screens) a mock
// answers instead; it is compiled out of the production build.

import { UI_PORT, type UiRequest, type UiResponse } from '../shared/protocol.ts'

const inExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id

export async function call<T>(req: UiRequest): Promise<T> {
  if (!inExtension) {
    if (import.meta.env.DEV) return (await import('./mock.ts')).mock(req) as Promise<T>
    throw new Error('Not running inside the extension')
  }
  const r = (await chrome.runtime.sendMessage(req)) as UiResponse<T> | undefined
  if (!r) throw new Error('The wallet did not answer')
  if (!r.ok) throw new Error(r.error)
  return r.value
}

/** Keeps the service worker awake while an approval window is open. */
export function keepAlive(): () => void {
  if (!inExtension) return () => {}
  let port: chrome.runtime.Port | null = chrome.runtime.connect({ name: UI_PORT })
  const t = setInterval(() => {
    try {
      port?.postMessage('ping')
    } catch {
      port = chrome.runtime.connect({ name: UI_PORT })
    }
  }, 20_000)
  return () => {
    clearInterval(t)
    port?.disconnect()
    port = null
  }
}
