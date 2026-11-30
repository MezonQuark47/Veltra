// The content script: a relay between the page and the service worker, in
// Chrome's isolated world. It speaks the Canton dApp SDK's window protocol
// (SPLICE_WALLET_* messages) on the page side and a port on the worker side.
//
// It never decides anything. It passes on only well-formed requests from
// this very window (not from frames or other windows), addressed to Veltra
// Wallet or to no wallet in particular, and posts answers back to this
// page's own origin only.

import { PAGE_PORT, PROVIDER_ID, type PageRpc, type WorkerToPage } from '../shared/protocol.ts'

const ORIGIN = window.location.origin
const MAX_REQUEST_CHARS = 2_500_000

let port: chrome.runtime.Port | null = null
const waiting = new Set<string | number>()

function reply(response: object) {
  window.postMessage({ type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', ...response } }, ORIGIN)
}

function connect(): chrome.runtime.Port {
  if (port) return port
  port = chrome.runtime.connect({ name: PAGE_PORT })
  port.onMessage.addListener((m: WorkerToPage) => {
    if (m.kind === 'event') {
      // a JSON-RPC notification (no id), as the SDK's transport expects
      window.postMessage({ type: 'SPLICE_WALLET_REQUEST', target: PROVIDER_ID, request: { jsonrpc: '2.0', method: m.event, params: m.params } }, ORIGIN)
      return
    }
    if (!waiting.delete(m.id)) return
    reply(m.kind === 'result' ? { id: m.id, result: m.result } : { id: m.id, error: m.error })
  })
  port.onDisconnect.addListener(() => {
    port = null
    // the worker restarted or the extension was updated: fail what was waiting
    for (const id of waiting) reply({ id, error: { code: 4900, message: 'Veltra Wallet disconnected, try again' } })
    waiting.clear()
  })
  return port
}

function forUs(target: unknown): boolean {
  return target === undefined || target === PROVIDER_ID
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== ORIGIN) return
  const d = event.data as Record<string, unknown> | null
  if (!d || typeof d !== 'object' || typeof d.type !== 'string') return

  if (d.type === 'SPLICE_WALLET_EXT_READY' && forUs(d.target)) {
    window.postMessage({ type: 'SPLICE_WALLET_EXT_ACK', target: d.target ?? PROVIDER_ID }, ORIGIN)
    return
  }
  if (d.type !== 'SPLICE_WALLET_REQUEST' || !forUs(d.target)) return
  const r = d.request as Record<string, unknown> | undefined
  // notifications (no id) are the wallet's own events echoing back
  if (!r || typeof r !== 'object' || r.id === undefined || r.id === null) return
  if (typeof r.id !== 'string' && typeof r.id !== 'number') return
  if (typeof r.method !== 'string' || r.method.length > 64) return
  if (waiting.has(r.id) || waiting.size > 32) return reply({ id: r.id, error: { code: -32002, message: 'Too many requests' } })
  let size = 0
  try {
    size = JSON.stringify(r.params ?? null).length
  } catch {
    return reply({ id: r.id, error: { code: -32602, message: 'Parameters must be JSON' } })
  }
  if (size > MAX_REQUEST_CHARS) return reply({ id: r.id, error: { code: -32602, message: 'Request too large' } })

  const msg: PageRpc = { kind: 'rpc', id: r.id, method: r.method, params: r.params }
  waiting.add(r.id)
  try {
    connect().postMessage(msg)
  } catch {
    waiting.delete(r.id)
    reply({ id: r.id, error: { code: 4900, message: 'Veltra Wallet is not available' } })
  }
})
