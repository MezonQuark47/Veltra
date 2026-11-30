// Runs in the page's own world, only to announce Veltra Wallet to Canton
// dApps (the SDK's EIP-6963-style discovery: they dispatch
// 'canton:requestProvider' and collect 'canton:announceProvider'). It holds
// no state, exposes nothing on window and talks to nothing: all requests go
// through window.postMessage to the content script.

import { PROVIDER_ID, PROVIDER_NAME } from '../shared/protocol.ts'
import icon from '../../public/icons/icon.svg?raw'

const detail = Object.freeze({
  id: PROVIDER_ID,
  name: PROVIDER_NAME,
  icon: `data:image/svg+xml;base64,${btoa(icon)}`,
  target: PROVIDER_ID,
})

const announce = () => window.dispatchEvent(new CustomEvent('canton:announceProvider', { detail }))

window.addEventListener('canton:requestProvider', announce)
announce()
