// Balances and transfers of token-standard (CIP-0056, V2) assets, made from
// inside the wallet itself.
//
// Reading: the party's Holding and TransferInstruction contracts, through the
// interface views, from the wallet's own ledger connection.
//
// Writing: a transfer, or an answer to one, is a choice on a registry's
// contract. The registry (Scan for Canton Coin; a relay for other tokens
// where the network has one) hands out the factory and the choice context.
// The registry is not trusted: whatever it returns, the node prepares the
// transaction, verify.ts decodes it and recomputes its hash, and checkIntent
// below requires that it is the transfer the user asked for before the user
// is even shown the confirmation.

import type { Network } from './networks.ts'
import { hasHiddenChars } from './policy.ts'
import type { TxNodeView, TxSummary } from './verify.ts'

export const HOLDING_V2 = '#splice-api-token-holding-v2:Splice.Api.Token.HoldingV2:Holding'
export const TRANSFER_INSTRUCTION_V2 = '#splice-api-token-transfer-instruction-v2:Splice.Api.Token.TransferInstructionV2:TransferInstruction'
export const TRANSFER_FACTORY_V2 = '#splice-api-token-transfer-instruction-v2:Splice.Api.Token.TransferInstructionV2:TransferFactory'
export const REASON_KEY = 'splice.lfdecentralizedtrust.org/reason'

/** How long a sent transfer waits for the receiver before it lapses. */
export const TRANSFER_TTL_MS = 7 * 86_400_000

export interface Instrument {
  admin: string
  id: string
}

export interface AssetLine {
  instrument: Instrument
  label: string
  /** spendable now */
  amount: string
  /** held but locked (in an allocation, a pending transfer, ...) */
  locked: string
  holdings: number
  /** whether the wallet knows a registry for it, i.e. can send it */
  sendable: boolean
}

export interface PendingTransfer {
  cid: string
  instrument: Instrument
  label: string
  amount: string
  sender: string | null
  receiver: string | null
  executeBefore?: string
  memo?: string
}

export interface Portfolio {
  networkId: string
  party: string
  assets: AssetLine[]
  incoming: PendingTransfer[]
  outgoing: PendingTransfer[]
  readAt: number
}

export type TransferAction = 'accept' | 'reject' | 'withdraw'

export type TransferIntent =
  | { kind: 'send'; instrument: Instrument; receiver: string; amount: string; memo: string }
  | { kind: TransferAction; instructionId: string }

// ------------------------------------------------------------ decimals

// Daml Numeric 10: amounts are kept as integers of 1e-10 units, never floats.
const SCALE = 10
const UNIT = 10n ** BigInt(SCALE)
const AMOUNT_RE = /^(\d{1,20})(?:\.(\d{1,10}))?$/

export function toUnits(s: string): bigint {
  const m = AMOUNT_RE.exec(s.trim())
  if (!m) throw new Error('Not an amount')
  return BigInt(m[1]) * UNIT + BigInt((m[2] ?? '').padEnd(SCALE, '0'))
}

/** Canonical Daml form, ten decimals: what goes on the ledger. */
export function toNumeric(u: bigint): string {
  const neg = u < 0n
  const a = neg ? -u : u
  return `${neg ? '-' : ''}${a / UNIT}.${(a % UNIT).toString().padStart(SCALE, '0')}`
}

/** Short form for people: trailing zeros dropped. */
export function showUnits(u: bigint): string {
  return toNumeric(u).replace(/\.?0+$/, '')
}

const unitsOf = (s: string): bigint => {
  try {
    return toUnits(s)
  } catch {
    return 0n
  }
}

// ------------------------------------------------------------ user input

const PARTY_RE = /^[A-Za-z0-9_\-:.]{1,185}::1220[0-9a-f]{64}$/

export function checkReceiver(input: string, me: string): string {
  const p = input.trim()
  if (!PARTY_RE.test(p)) throw new Error('That is not a Canton party id (name::1220…)')
  if (p === me) throw new Error('That is your own party')
  return p
}

export function checkAmount(input: string, available: bigint): string {
  let u: bigint
  try {
    u = toUnits(input)
  } catch {
    throw new Error('Enter an amount, at most 10 decimals')
  }
  if (u <= 0n) throw new Error('The amount must be more than zero')
  if (u > available) throw new Error(`More than you can send (${showUnits(available)})`)
  return toNumeric(u)
}

export function checkMemo(input: string): string {
  const m = input.trim()
  if (m.length > 140) throw new Error('Keep the memo under 140 characters')
  if (hasHiddenChars(m)) throw new Error('The memo contains invisible characters')
  return m
}

// ------------------------------------------------------------ reading

export interface HoldingView {
  account: { owner: string | null }
  instrumentId: Instrument
  amount: string
  lock: unknown
}

export interface InstructionView {
  transfer: {
    sender: { owner: string | null }
    receiver: { owner: string | null }
    amount: string
    instrumentId: Instrument
    executeBefore?: string
    meta?: { values?: Record<string, string> }
  }
}

export interface Row<V> {
  contractId: string
  view: V
}

const same = (a: Instrument, b: Instrument) => a.admin === b.admin && a.id === b.id
const keyOf = (i: Instrument) => `${i.id}@${i.admin}`

export function instrumentLabel(i: Instrument, dso?: string): string {
  if (dso && i.admin === dso && i.id === 'Amulet') return 'CC'
  return i.id.length > 16 ? `${i.id.slice(0, 15)}…` : i.id
}

/** Builds the portfolio from raw interface rows. Pure, for tests. */
export function portfolioOf(
  party: string,
  networkId: string,
  holdings: Array<Row<HoldingView>>,
  instructions: Array<Row<InstructionView>>,
  dso: string | undefined,
  sendable: (i: Instrument) => boolean,
): Portfolio {
  const lines = new Map<string, { instrument: Instrument; free: bigint; locked: bigint; n: number }>()
  for (const h of holdings) {
    const v = h.view
    if (v?.account?.owner !== party || !v.instrumentId) continue
    const k = keyOf(v.instrumentId)
    const line = lines.get(k) ?? { instrument: v.instrumentId, free: 0n, locked: 0n, n: 0 }
    const amt = unitsOf(v.amount)
    if (v.lock) line.locked += amt
    else line.free += amt
    line.n++
    lines.set(k, line)
  }
  const assets = [...lines.values()]
    .map((l) => ({ instrument: l.instrument, label: instrumentLabel(l.instrument, dso), amount: showUnits(l.free), locked: showUnits(l.locked), holdings: l.n, sendable: sendable(l.instrument) }))
    // Canton Coin first, then by name
    .sort((a, b) => Number(b.label === 'CC') - Number(a.label === 'CC') || a.label.localeCompare(b.label))

  const pending = (i: Row<InstructionView>): PendingTransfer => {
    const t = i.view.transfer
    const memo = t.meta?.values?.[REASON_KEY]
    return {
      cid: i.contractId,
      instrument: t.instrumentId,
      label: instrumentLabel(t.instrumentId, dso),
      amount: showUnits(unitsOf(t.amount)),
      sender: t.sender.owner,
      receiver: t.receiver.owner,
      executeBefore: t.executeBefore,
      ...(memo && !hasHiddenChars(memo) ? { memo: memo.slice(0, 140) } : {}),
    }
  }
  const valid = instructions.filter((i) => i.view?.transfer?.instrumentId && i.view.transfer.sender && i.view.transfer.receiver)
  return {
    networkId,
    party,
    assets,
    incoming: valid.filter((i) => i.view.transfer.receiver.owner === party && i.view.transfer.sender.owner !== party).map(pending),
    outgoing: valid.filter((i) => i.view.transfer.sender.owner === party && i.view.transfer.receiver.owner !== party).map(pending),
    readAt: Date.now(),
  }
}

/** Unlocked holdings of one instrument: the inputs of a transfer. */
export function inputsFor(party: string, holdings: Array<Row<HoldingView>>, instrument: Instrument): { cids: string[]; total: bigint } {
  const mine = holdings.filter((h) => h.view?.account?.owner === party && !h.view.lock && h.view.instrumentId && same(h.view.instrumentId, instrument))
  return { cids: mine.map((h) => h.contractId), total: mine.reduce((s, h) => s + unitsOf(h.view.amount), 0n) }
}

// ------------------------------------------------------------ commands

export function transferArguments(party: string, intent: Extract<TransferIntent, { kind: 'send' }>, inputs: string[], now = Date.now()) {
  return {
    transfer: {
      sender: { owner: party, provider: null, id: '' },
      receiver: { owner: intent.receiver, provider: null, id: '' },
      amount: intent.amount,
      instrumentId: intent.instrument,
      // a little in the past, so the registry never sees a time ahead of the ledger
      requestedAt: new Date(now - 5_000).toISOString(),
      executeBefore: new Date(now + TRANSFER_TTL_MS).toISOString(),
      inputHoldingCids: inputs,
      meta: { values: intent.memo ? { [REASON_KEY]: intent.memo } : {} },
    },
    actors: [party],
    extraArgs: { context: { values: {} }, meta: { values: {} } },
  }
}

export const CHOICE_OF: Record<TransferAction, string> = {
  accept: 'TransferInstruction_Accept',
  reject: 'TransferInstruction_Reject',
  withdraw: 'TransferInstruction_Withdraw',
}

// ------------------------------------------------------------ intent check

function strings(v: unknown, out: Set<string>, depth = 0) {
  if (depth > 32 || out.size > 5000) return
  if (typeof v === 'string') out.add(v)
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out, depth + 1))
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out, depth + 1))
}

function amounts(v: unknown): bigint[] {
  const s = new Set<string>()
  strings(v, s)
  return [...s].flatMap((x) => (AMOUNT_RE.test(x) ? [toUnits(x)] : []))
}

/**
 * Requires that a prepared transaction is the one the user asked for in the
 * wallet: one root, exercising the expected choice, and for a send, the
 * receiver, the sender and the exact amount in its argument. Throws with a
 * plain reason otherwise.
 */
export function checkIntent(summary: TxSummary, intent: TransferIntent, party: string): void {
  if (summary.roots.length !== 1) throw new Error('The registry returned more than one action')
  const root: TxNodeView = summary.roots[0]
  if (root.kind !== 'exercise') throw new Error('The registry returned something other than a transfer')
  if (intent.kind === 'send') {
    if (root.choice !== 'TransferFactory_Transfer') throw new Error('The registry returned something other than a transfer')
    const arg = root.argument as { transfer?: { sender?: unknown; receiver?: unknown; amount?: unknown } } | undefined
    const seen = new Set<string>()
    strings(arg, seen)
    if (!seen.has(intent.receiver)) throw new Error('The prepared transfer goes to someone else')
    if (!seen.has(party)) throw new Error('The prepared transfer is not from you')
    const want = toUnits(intent.amount)
    if (!amounts(arg).some((a) => a === want)) throw new Error('The prepared transfer has a different amount')
    // labelled fields, when the node keeps them, must match exactly
    const t = arg?.transfer
    if (t && typeof t === 'object') {
      const owner = (x: unknown) => (x && typeof x === 'object' ? (x as { owner?: unknown }).owner : x)
      if (t.receiver !== undefined && owner(t.receiver) !== intent.receiver) throw new Error('The prepared transfer goes to someone else')
      if (t.sender !== undefined && owner(t.sender) !== party) throw new Error('The prepared transfer is not from you')
      if (typeof t.amount === 'string' && toUnits(t.amount) !== want) throw new Error('The prepared transfer has a different amount')
    }
    return
  }
  if (root.choice !== CHOICE_OF[intent.kind]) throw new Error('The registry returned a different action')
  if (!root.actingParties.includes(party)) throw new Error('The action would not be yours')
}

// ------------------------------------------------------------ registries

export interface DisclosedContract {
  templateId: string
  contractId: string
  createdEventBlob: string
  synchronizerId: string
}

export interface ChoiceArgs {
  extraArgs: { context: { values: Record<string, unknown> }; meta: { values: Record<string, unknown> } }
  disclosed: DisclosedContract[]
}

export interface FactoryCall extends ChoiceArgs {
  factoryId: string
}

interface WireContext {
  choiceContextData?: { values?: Record<string, unknown> }
  disclosedContracts?: Array<Record<string, unknown>>
}

const TIMEOUT_MS = 20_000

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      redirect: 'error',
      signal: ctrl.signal,
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`The token registry refused (${res.status})`)
    if (text.length > 4 * 1024 * 1024) throw new Error('The token registry answer is too large')
    return JSON.parse(text) as T
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error('The token registry did not answer in time')
    if (e instanceof SyntaxError) throw new Error('The token registry answered with something unreadable')
    throw e instanceof Error && e.message.startsWith('The token registry') ? e : new Error('Cannot reach the token registry')
  } finally {
    clearTimeout(timer)
  }
}

function disclosedOf(list: unknown): DisclosedContract[] {
  if (!Array.isArray(list) || list.length > 32) throw new Error('The token registry answered with something unreadable')
  const seen = new Map<string, DisclosedContract>()
  for (const d of list as Array<Record<string, unknown>>) {
    const c = { templateId: d?.templateId, contractId: d?.contractId, createdEventBlob: d?.createdEventBlob, synchronizerId: d?.synchronizerId }
    if (Object.values(c).some((x) => typeof x !== 'string')) throw new Error('The token registry answered with something unreadable')
    seen.set(c.contractId as string, c as DisclosedContract)
  }
  return [...seen.values()]
}

const fromWire = (ctx: WireContext | undefined): ChoiceArgs => ({
  extraArgs: { context: { values: ctx?.choiceContextData?.values ?? {} }, meta: { values: {} } },
  disclosed: disclosedOf(ctx?.disclosedContracts ?? []),
})

function fromRelay(r: unknown): ChoiceArgs {
  const x = r as { extraArgs?: { context?: { values?: Record<string, unknown> } }; disclosed?: unknown }
  return { extraArgs: { context: { values: x?.extraArgs?.context?.values ?? {} }, meta: { values: {} } }, disclosed: disclosedOf(x?.disclosed ?? []) }
}

/**
 * Finds the registry of a token: Canton Coin's is Scan; any other admin's
 * goes through the network's registry relay, if it has one.
 */
export class Registries {
  private readonly net: Network
  private dsoParty?: Promise<string | undefined>
  constructor(net: Network) {
    this.net = net
  }

  dso(): Promise<string | undefined> {
    if (!this.net.scanUrl) return Promise.resolve(undefined)
    this.dsoParty ??= fetch(`${this.net.scanUrl}/api/scan/v0/dso-party-id`, { credentials: 'omit', redirect: 'error' })
      .then((r) => (r.ok ? (r.json() as Promise<{ dso_party_id?: unknown }>) : {}))
      .then((j) => (typeof (j as { dso_party_id?: unknown }).dso_party_id === 'string' ? ((j as { dso_party_id: string }).dso_party_id) : undefined))
      .catch(() => {
        this.dsoParty = undefined
        return undefined
      })
    return this.dsoParty
  }

  private async route(admin: string): Promise<{ scan: string } | { relay: string }> {
    if (this.net.scanUrl && admin === (await this.dso())) return { scan: this.net.scanUrl }
    if (this.net.registryRelay) return { relay: `${this.net.registryRelay}/${encodeURIComponent(admin)}` }
    throw new Error(`No registry for this token on ${this.net.label} yet`)
  }

  async transferFactory(admin: string, choiceArguments: unknown): Promise<FactoryCall> {
    const r = await this.route(admin)
    if ('scan' in r) {
      const w = await postJson<{ factoryId?: unknown; choiceContext?: WireContext }>(`${r.scan}/registry/transfer-instruction/v2/transfer-factory`, { choiceArguments, excludeDebugFields: true })
      if (typeof w.factoryId !== 'string') throw new Error('The token registry answered with something unreadable')
      return { factoryId: w.factoryId, ...fromWire(w.choiceContext) }
    }
    const w = await postJson<{ factoryId?: unknown }>(`${r.relay}/transfer-factory`, { choiceArguments })
    if (typeof w.factoryId !== 'string') throw new Error('The token registry answered with something unreadable')
    return { factoryId: w.factoryId, ...fromRelay(w) }
  }

  async transferChoice(admin: string, instructionId: string, action: TransferAction): Promise<ChoiceArgs> {
    const r = await this.route(admin)
    const id = encodeURIComponent(instructionId)
    if ('scan' in r) return fromWire(await postJson<WireContext>(`${r.scan}/registry/transfer-instruction/v2/${id}/choice-contexts/${action}`, { meta: {}, excludeDebugFields: true }))
    return fromRelay(await postJson(`${r.relay}/transfers/${id}/${action}`, {}))
  }
}
