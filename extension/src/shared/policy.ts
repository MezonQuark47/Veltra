// What a connected site may do with the wallet's ledger connection
// (CIP-0103 `ledgerApi`) and with `prepareExecute`. The wallet's ledger
// credentials can read more than one party and can manage the node, so a
// site gets a narrow, read-only window onto the user's own party, and
// commands only for that party.

import { ERR, RpcError } from './protocol.ts'

const READ_GET = [/^\/v2\/version$/, /^\/v2\/state\/ledger-end$/, /^\/v2\/state\/connected-synchronizers$/, /^\/v2\/packages(\/[0-9a-f]{64}\/status)?$/]
const READ_POST = new Set(['/v2/state/active-contracts', '/v2/updates/flats', '/v2/updates/trees', '/v2/updates', '/v2/events/events-by-contract-id'])

const MAX_BODY = 256 * 1024

function bad(msg: string): never {
  throw new RpcError(ERR.invalidParams, msg)
}

function onlyParty(filter: unknown, party: string, where: string) {
  if (filter === undefined || filter === null) return
  if (typeof filter !== 'object') bad(`${where} must be an object`)
  const f = filter as Record<string, unknown>
  if ('filtersForAnyParty' in f && f.filtersForAnyParty != null) bad('Reading for any party is not allowed')
  const byParty = f.filtersByParty
  if (byParty !== undefined) {
    if (!byParty || typeof byParty !== 'object') bad('filtersByParty must be an object')
    for (const p of Object.keys(byParty as object)) if (p !== party) bad('A site may only read the connected party')
  }
}

/**
 * Checks a site's `ledgerApi` request and returns the path and body to send.
 * Only reads, only the user's own party; anything else is refused.
 */
export function checkLedgerApi(params: unknown, party: string): { method: 'GET' | 'POST'; path: string; body?: unknown } {
  if (!params || typeof params !== 'object') bad('Missing parameters')
  const p = params as { requestMethod?: unknown; resource?: unknown; body?: unknown; query?: unknown }
  const method = String(p.requestMethod ?? '').toUpperCase()
  const resource = typeof p.resource === 'string' ? p.resource : bad('resource must be a string')
  if (resource.length > 200 || !resource.startsWith('/v2/') || resource.includes('..') || /[?#\s]/.test(resource)) bad('Not an allowed Ledger API path')

  let query = ''
  if (p.query !== undefined) {
    if (!p.query || typeof p.query !== 'object') bad('query must be an object')
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(p.query as Record<string, unknown>)) {
      if (!/^[a-zA-Z]{1,40}$/.test(k) || !['string', 'number', 'boolean'].includes(typeof v)) bad('Unsupported query parameter')
      if (k === 'party' || k === 'parties') {
        if (String(v) !== party) bad('A site may only read the connected party')
      }
      q.set(k, String(v))
    }
    query = q.size ? `?${q}` : ''
  }

  if (method === 'GET') {
    if (!READ_GET.some((re) => re.test(resource))) bad('Not an allowed Ledger API read')
    return { method: 'GET', path: resource + query }
  }
  if (method !== 'POST') bad('Only GET and POST reads are allowed')
  if (!READ_POST.has(resource)) bad('Not an allowed Ledger API read')
  const body = p.body ?? {}
  if (typeof body !== 'object' || Array.isArray(body)) bad('body must be an object')
  if (JSON.stringify(body).length > MAX_BODY) bad('Request too large')
  const b = body as Record<string, unknown>
  onlyParty(b.filter, party, 'filter')
  if (b.eventFormat && typeof b.eventFormat === 'object') onlyParty(b.eventFormat, party, 'eventFormat')
  if (b.updateFormat && typeof b.updateFormat === 'object') {
    const u = b.updateFormat as Record<string, unknown>
    for (const k of ['includeTransactions', 'includeReassignments']) {
      const inner = u[k] as Record<string, unknown> | undefined
      if (inner && typeof inner === 'object') onlyParty(inner.eventFormat ?? inner, party, `updateFormat.${k}`)
    }
    if (u.includeTopologyEvents) bad('Topology events are not available to sites')
  }
  if ('requestingParties' in b) {
    const rp = b.requestingParties
    if (!Array.isArray(rp) || rp.some((x) => x !== party)) bad('A site may only read the connected party')
  }
  return { method: 'POST', path: resource + query, body }
}

const COMMAND_KINDS = new Set(['CreateCommand', 'ExerciseCommand', 'CreateAndExerciseCommand', 'ExerciseByKeyCommand'])

export interface CheckedPrepare {
  commandId: string
  commands: unknown[]
  readAs: string[]
  disclosedContracts: unknown[]
  synchronizerId?: string
  packageIdSelectionPreference?: string[]
}

/** Checks `prepareExecute` parameters: the wallet's own party only, sane sizes. */
export function checkPrepare(params: unknown, party: string): CheckedPrepare {
  if (!params || typeof params !== 'object') bad('Missing parameters')
  const p = params as Record<string, unknown>
  if (JSON.stringify(p).length > 2 * 1024 * 1024) bad('Request too large')
  const commands = Array.isArray(p.commands) ? p.commands : bad('commands must be an array')
  if (commands.length < 1 || commands.length > 8) bad('Expected between 1 and 8 commands')
  for (const c of commands) {
    if (!c || typeof c !== 'object' || Object.keys(c).length !== 1 || !COMMAND_KINDS.has(Object.keys(c)[0])) bad('Unsupported command')
  }
  if (p.actAs !== undefined && (!Array.isArray(p.actAs) || p.actAs.length !== 1 || p.actAs[0] !== party)) bad('The wallet can only act as its own party')
  const readAs = p.readAs === undefined ? [] : Array.isArray(p.readAs) ? p.readAs : bad('readAs must be an array')
  if (readAs.some((r) => r !== party)) bad('The wallet can only read as its own party')
  const commandId = p.commandId === undefined ? crypto.randomUUID() : typeof p.commandId === 'string' && /^[\w:\-.#/ ]{1,255}$/.test(p.commandId) ? p.commandId : bad('Invalid commandId')
  const disclosed = p.disclosedContracts === undefined ? [] : Array.isArray(p.disclosedContracts) ? p.disclosedContracts : bad('disclosedContracts must be an array')
  if (disclosed.length > 64) bad('Too many disclosed contracts')
  for (const d of disclosed) if (!d || typeof d !== 'object' || typeof (d as { createdEventBlob?: unknown }).createdEventBlob !== 'string') bad('Invalid disclosed contract')
  const sync = p.synchronizerId === undefined ? undefined : typeof p.synchronizerId === 'string' ? p.synchronizerId : bad('Invalid synchronizerId')
  const pref = p.packageIdSelectionPreference
  if (pref !== undefined && (!Array.isArray(pref) || pref.some((x) => typeof x !== 'string'))) bad('Invalid packageIdSelectionPreference')
  return { commandId, commands, readAs: readAs as string[], disclosedContracts: disclosed, synchronizerId: sync, packageIdSelectionPreference: pref as string[] | undefined }
}

/** Origins a site may connect from: https, or http on this machine. */
export function allowedOrigin(origin: string | undefined): origin is string {
  if (!origin) return false
  try {
    const u = new URL(origin)
    if (u.origin !== origin) return false
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')
  } catch {
    return false
  }
}

// Invisible and direction-changing characters, which could make a message
// read differently on screen from what is signed.
const HIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/

export const hasHiddenChars = (s: string) => HIDDEN_CHARS.test(s)

/** Checks `signMessage` parameters and returns the message. */
export function checkMessage(params: unknown): string {
  const message = (params as { message?: unknown } | undefined)?.message
  if (typeof message !== 'string' || !message || message.length > 4000) bad('message must be a non-empty string of at most 4000 characters')
  if (HIDDEN_CHARS.test(message)) bad('message contains invisible or direction-changing characters')
  return message
}

/**
 * Bytes signed for `signMessage`: a fixed prefix, the site's origin and the
 * message. The prefix means a site can never get the key to sign a
 * transaction hash disguised as a message.
 */
export function messagePayload(origin: string, message: string): Uint8Array {
  return new TextEncoder().encode(`\u0019Veltra Wallet signed message\nOrigin: ${origin}\n\n${message}`)
}
