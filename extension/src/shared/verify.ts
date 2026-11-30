// What the wallet checks before its key signs anything. The node that
// prepares a transaction is not trusted: every hash is recomputed here from
// the raw bytes, every decoded field is checked against what the user asked
// for, and anything unexpected fails closed.
//
// Decoding and transaction hashing use Digital Asset's own libraries
// (@canton-network/core-tx-visualizer, core-tx-hashing, core-ledger-proto).

import {
  computeMultiHashForTopology,
  computeSha256CantonHash,
  decodePreparedTransaction,
  hashPreparedTransaction,
} from '@canton-network/core-tx-visualizer'
import { TopologyTransaction, type PreparedTransaction } from '@canton-network/core-ledger-proto'
import { decodeHash, equalBytes, fromBase64, toBase64 } from './bytes.ts'
import { rawKeyOf } from './keys.ts'

export class VerificationError extends Error {}

function fail(msg: string): never {
  throw new VerificationError(msg)
}

// ------------------------------------------------------------ onboarding

// Canton's hash purposes (HashPurpose): one per topology transaction, one
// for the combined hash of all of them.
const PURPOSE_TOPOLOGY_TX = 11
const PURPOSE_MULTI_TOPOLOGY = 55

const OP_ADD_REPLACE = 1
const PERMISSION_SUBMISSION = 1
const PERMISSION_CONFIRMATION = 2
const PERMISSION_OBSERVATION = 3

export interface Hosting {
  participantUid: string
  permission: 'confirmation' | 'observation'
}

export interface OnboardingCheck {
  partyId: string
  multiHash: Uint8Array
  hosting: Hosting[]
}

// Topology transactions come wrapped in an UntypedVersionedMessage
// (field 1: the serialized transaction, field 2: its version). Reads the
// wrapper by hand; a bare transaction (field 1 is a varint) passes through.
function unwrapVersioned(bytes: Uint8Array): Uint8Array {
  let i = 0
  const varint = () => {
    let shift = 0
    let n = 0
    for (;;) {
      if (i >= bytes.length) fail('Truncated topology transaction')
      const b = bytes[i++]
      n += (b & 0x7f) * 2 ** shift
      if (!(b & 0x80)) return n
      shift += 7
      if (shift > 49) fail('Malformed topology transaction')
    }
  }
  let inner: Uint8Array | undefined
  while (i < bytes.length) {
    const tag = varint()
    const field = Math.floor(tag / 8)
    const wire = tag & 7
    if (field === 1 && wire === 0) return bytes // a bare TopologyTransaction
    if (wire === 2) {
      const len = varint()
      if (i + len > bytes.length) fail('Truncated topology transaction')
      if (field === 1) inner = bytes.subarray(i, i + len)
      i += len
    } else if (wire === 0) varint()
    else fail('Unexpected field in a topology transaction')
  }
  return inner ?? fail('Empty topology transaction')
}

/**
 * Checks what the node returned for a new party before the key signs it:
 * the party and fingerprint are this key's, every transaction only adds
 * mappings for this party and key, no participant may submit for the party
 * (it hosts with confirmation or observation rights only), and the
 * multi-hash recomputed from the transactions equals the node's.
 */
export async function verifyOnboarding(input: {
  partyHint: string
  publicKey: Uint8Array // raw Ed25519
  fingerprint: string
  partyId: string
  publicKeyFingerprint: string
  topologyTransactions: string[]
  multiHash: string
}): Promise<OnboardingCheck> {
  const expectedParty = `${input.partyHint}::${input.fingerprint}`
  if (input.publicKeyFingerprint !== input.fingerprint) fail('The node reported a different key fingerprint')
  if (input.partyId !== expectedParty) fail('The node proposed a party that is not derived from this key')
  if (!input.topologyTransactions.length || input.topologyTransactions.length > 8) fail('Unexpected number of topology transactions')

  const ownKey = (k: { publicKey: Uint8Array } | undefined) => {
    const raw = k ? rawKeyOf(k.publicKey) : undefined
    return !!raw && equalBytes(raw, input.publicKey)
  }
  const hosting: Hosting[] = []
  let sawPartyToParticipant = false
  const hashes: Uint8Array[] = []

  for (const b64 of input.topologyTransactions) {
    const bytes = fromBase64(b64)
    hashes.push(await computeSha256CantonHash(PURPOSE_TOPOLOGY_TX, bytes))
    let tx: TopologyTransaction
    try {
      tx = TopologyTransaction.fromBinary(unwrapVersioned(bytes), { readUnknownField: 'throw' })
    } catch (e) {
      throw e instanceof VerificationError ? e : new VerificationError('A topology transaction could not be decoded')
    }
    if (tx.operation !== OP_ADD_REPLACE) fail('A topology transaction would remove something')
    const m = tx.mapping?.mapping
    switch (m?.oneofKind) {
      case 'namespaceDelegation': {
        const d = m.namespaceDelegation
        if (d.namespace !== input.fingerprint || !ownKey(d.targetKey)) fail('A namespace delegation names another key')
        break
      }
      case 'partyToKeyMapping': {
        const p = m.partyToKeyMapping
        if (p.party !== expectedParty) fail('A key mapping is for another party')
        if (p.threshold !== 1 || p.signingKeys.length !== 1 || !ownKey(p.signingKeys[0])) fail('The party would be controlled by other keys')
        break
      }
      case 'partyToParticipant': {
        const p = m.partyToParticipant
        if (p.party !== expectedParty) fail('A hosting transaction is for another party')
        if (!p.participants.length) fail('The party would have no hosting node')
        if (p.partySigningKeys && (p.partySigningKeys.threshold !== 1 || p.partySigningKeys.keys.length !== 1 || !ownKey(p.partySigningKeys.keys[0])))
          fail('The party would be controlled by other keys')
        for (const h of p.participants) {
          if (h.permission === PERMISSION_SUBMISSION) fail('A node would be allowed to submit for the party without its key')
          if (h.permission !== PERMISSION_CONFIRMATION && h.permission !== PERMISSION_OBSERVATION) fail('Unknown hosting permission')
          hosting.push({ participantUid: h.participantUid, permission: h.permission === PERMISSION_CONFIRMATION ? 'confirmation' : 'observation' })
        }
        sawPartyToParticipant = true
        break
      }
      default:
        fail(`Unexpected topology mapping: ${m?.oneofKind ?? 'none'}`)
    }
  }
  if (!sawPartyToParticipant) fail('The party would not be hosted anywhere')

  const multiHash = await computeSha256CantonHash(PURPOSE_MULTI_TOPOLOGY, await computeMultiHashForTopology(hashes))
  if (!equalBytes(multiHash, decodeHash(input.multiHash))) fail('The node’s onboarding hash does not match its transactions')
  return { partyId: expectedParty, multiHash, hosting }
}

// ------------------------------------------------------------ transactions

export interface TxNodeView {
  kind: 'create' | 'exercise' | 'fetch' | 'rollback'
  template: string
  choice?: string
  consuming?: boolean
  actingParties: string[]
  signatories: string[]
  argument?: unknown
  children: TxNodeView[]
}

export interface TxSummary {
  actAs: string[]
  commandId: string
  synchronizerId: string
  roots: TxNodeView[]
  nodeCount: number
  /** every party the transaction touches */
  parties: string[]
  /** a short, readable list of what matters most: amounts, sender, receiver */
  highlights: Array<{ label: string; value: string }>
  maxRecordTime?: string
  hash: string // base64, recomputed here
}

export interface PreparedCheck {
  hash: Uint8Array
  summary: TxSummary
}

type ProtoValue = { sum?: { oneofKind?: string; [k: string]: unknown } }

const MICROS_LIMIT = 8.64e15 * 1000

function micros(v: unknown): string {
  const n = typeof v === 'bigint' ? Number(v) : Number(v)
  if (!Number.isFinite(n) || Math.abs(n) > MICROS_LIMIT) return String(v)
  return new Date(n / 1000).toISOString()
}

/** A Daml value as plain JSON, for display only. Depth- and size-limited. */
export function valueToJson(v: ProtoValue | undefined, depth = 0): unknown {
  if (!v?.sum?.oneofKind) return null
  if (depth > 24) return '…'
  const s = v.sum
  const k = s.oneofKind as string
  const x = s[k] as Record<string, unknown> | string | number | bigint | boolean
  switch (k) {
    case 'unit':
      return {}
    case 'bool':
    case 'text':
    case 'party':
    case 'numeric':
      return x
    case 'int64':
      return String(x)
    case 'contractId':
      return `#${String(x)}`
    case 'timestamp':
      return micros(x)
    case 'date':
      return new Date(Number(x) * 86_400_000).toISOString().slice(0, 10)
    case 'optional':
      return valueToJson((x as { value?: ProtoValue }).value, depth + 1)
    case 'list':
      return ((x as { elements: ProtoValue[] }).elements ?? []).slice(0, 200).map((e) => valueToJson(e, depth + 1))
    case 'record': {
      const out: Record<string, unknown> = {}
      for (const [i, f] of ((x as { fields: Array<{ label: string; value?: ProtoValue }> }).fields ?? []).entries()) out[f.label || `_${i}`] = valueToJson(f.value, depth + 1)
      return out
    }
    case 'variant': {
      const vv = x as { constructor: string; value?: ProtoValue }
      return { [vv.constructor]: valueToJson(vv.value, depth + 1) }
    }
    case 'enum':
      return (x as { constructor: string }).constructor
    case 'textMap': {
      const out: Record<string, unknown> = {}
      for (const e of (x as { entries: Array<{ key: string; value?: ProtoValue }> }).entries ?? []) out[e.key] = valueToJson(e.value, depth + 1)
      return out
    }
    case 'genMap':
      return ((x as { entries: Array<{ key?: ProtoValue; value?: ProtoValue }> }).entries ?? []).map((e) => [valueToJson(e.key, depth + 1), valueToJson(e.value, depth + 1)])
    default:
      return `<${k}>`
  }
}

// Labels worth lifting out of a transaction's arguments for the approval
// screen, in the order they are shown.
const HIGHLIGHT_KEYS: Array<[RegExp, string]> = [
  [/^sender$/i, 'From'],
  [/^(receiver|recipient)$/i, 'To'],
  [/^amount$/i, 'Amount'],
  [/^(instrumentId|instrument)$/i, 'Token'],
  [/^(requestedAt|executeBefore|expiresAt|deadline)$/i, 'Valid until'],
  [/^(memo|reason)$/i, 'Memo'],
]

function collectHighlights(arg: unknown, out: Array<{ label: string; value: string }>, depth = 0) {
  if (!arg || typeof arg !== 'object' || depth > 6 || out.length >= 8) return
  for (const [key, val] of Object.entries(arg as Record<string, unknown>)) {
    const hit = HIGHLIGHT_KEYS.find(([re]) => re.test(key))
    if (hit && out.length < 8) {
      let shown: string | undefined
      if (typeof val === 'string') shown = val
      else if (val && typeof val === 'object' && 'id' in (val as object)) shown = String((val as { id: unknown }).id)
      if (shown !== undefined && !out.some((h) => h.label === hit[1] && h.value === shown)) out.push({ label: hit[1], value: shown })
    }
    if (val && typeof val === 'object') collectHighlights(val, out, depth + 1)
  }
}

function templateName(packageName: string, id: { moduleName: string; entityName: string } | undefined) {
  return id ? `${packageName}:${id.moduleName}:${id.entityName}` : packageName
}

function summarize(tx: PreparedTransaction, hash: Uint8Array): TxSummary {
  const nodes = new Map<string, NonNullable<PreparedTransaction['transaction']>['nodes'][number]>()
  for (const n of tx.transaction?.nodes ?? []) nodes.set(n.nodeId, n)
  const parties = new Set<string>()
  const seen = new Set<string>()

  const view = (id: string, depth: number): TxNodeView => {
    if (depth > 64 || seen.has(id)) fail('The transaction tree is malformed')
    seen.add(id)
    const node = nodes.get(id) ?? fail('The transaction refers to a missing node')
    if (node.versionedNode.oneofKind !== 'v1') fail('Unsupported transaction node version')
    const t = node.versionedNode.v1.nodeType
    const add = (ps: string[]) => ps.forEach((p) => parties.add(p))
    switch (t.oneofKind) {
      case 'create': {
        const c = t.create
        add(c.signatories)
        add(c.stakeholders)
        return { kind: 'create', template: templateName(c.packageName, c.templateId), actingParties: [], signatories: c.signatories, argument: valueToJson(c.argument as ProtoValue), children: [] }
      }
      case 'exercise': {
        const e = t.exercise
        add(e.signatories)
        add(e.stakeholders)
        add(e.actingParties)
        return {
          kind: 'exercise',
          template: templateName(e.packageName, e.templateId),
          choice: e.choiceId,
          consuming: e.consuming,
          actingParties: e.actingParties,
          signatories: e.signatories,
          argument: valueToJson(e.chosenValue as ProtoValue),
          children: e.children.map((c) => view(c, depth + 1)),
        }
      }
      case 'fetch': {
        const f = t.fetch
        add(f.signatories)
        add(f.actingParties)
        return { kind: 'fetch', template: templateName(f.packageName, f.templateId), actingParties: f.actingParties, signatories: f.signatories, children: [] }
      }
      case 'rollback':
        return { kind: 'rollback', template: 'rollback', actingParties: [], signatories: [], children: t.rollback.children.map((c) => view(c, depth + 1)) }
      default:
        return fail('Unknown transaction node')
    }
  }

  const roots = (tx.transaction?.roots ?? []).map((r) => view(r, 0))
  const highlights: Array<{ label: string; value: string }> = []
  for (const r of roots) collectHighlights(r.argument, highlights)
  const meta = tx.metadata
  return {
    actAs: meta?.submitterInfo?.actAs ?? [],
    commandId: meta?.submitterInfo?.commandId ?? '',
    synchronizerId: meta?.synchronizerId ?? '',
    roots,
    nodeCount: nodes.size,
    parties: [...parties],
    highlights,
    maxRecordTime: meta?.maxRecordTime !== undefined ? micros(meta.maxRecordTime) : undefined,
    hash: toBase64(hash),
  }
}

const SUPPORTED_SCHEMES = new Set(['HASHING_SCHEME_VERSION_V2', 'HASHING_SCHEME_VERSION_V3'])

/**
 * Checks a prepared transaction before signing: decodes it strictly
 * (unknown fields refused), recomputes its hash and requires it to equal the
 * node's, and requires that it acts as the wallet's party alone, with the
 * command id the dApp sent. Returns the recomputed hash, which is what gets
 * signed, and a readable summary for the approval screen.
 */
export async function verifyPrepared(
  prepared: { preparedTransaction: string; preparedTransactionHash: string; hashingSchemeVersion: string },
  expect: { party: string; commandId: string },
): Promise<PreparedCheck> {
  if (!SUPPORTED_SCHEMES.has(prepared.hashingSchemeVersion)) fail(`Unsupported hashing scheme ${prepared.hashingSchemeVersion}`)
  let tx: PreparedTransaction
  try {
    tx = decodePreparedTransaction(prepared.preparedTransaction, { readUnknownField: 'throw' })
  } catch {
    return fail('The prepared transaction could not be decoded')
  }
  const recomputed = fromBase64(
    await hashPreparedTransaction(tx, 'base64', { readUnknownField: 'throw', hashingScheme: prepared.hashingSchemeVersion as 'HASHING_SCHEME_VERSION_V2' }),
  )
  if (!equalBytes(recomputed, decodeHash(prepared.preparedTransactionHash))) fail('The node’s transaction hash does not match the transaction')
  const actAs = tx.metadata?.submitterInfo?.actAs ?? []
  if (actAs.length !== 1 || actAs[0] !== expect.party) fail('The transaction would act for other parties')
  if ((tx.metadata?.submitterInfo?.commandId ?? '') !== expect.commandId) fail('The transaction is not the one requested')
  return { hash: recomputed, summary: summarize(tx, recomputed) }
}
