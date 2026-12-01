// The service worker: the only place the signing key is ever used.
//
// Storage
//   chrome.storage.local    the sealed vault, public identity, accounts,
//                           site permissions, settings. Nothing secret in clear.
//   chrome.storage.session  the unlocked secret key: memory only, gone when the
//                           browser closes, cleared on lock and auto-lock, and
//                           readable only by extension pages and this worker
//                           (TRUSTED_CONTEXTS, never content scripts).
//
// Trust
//   Sites talk to the worker only through the content script's port; their
//   origin comes from Chrome (port.sender), never from the message. Extension
//   pages are recognised by their URL. Every signature needs a decision the
//   user makes in an approval window the worker itself opened.

import { fromBase64, toBase64, wipe } from '../shared/bytes.ts'
import { deriveSecretKey, fingerprintOf, isValidMnemonic, normalizeMnemonic, publicKeyOf, sign, spkiOf } from '../shared/keys.ts'
import { Ledger, LedgerError, type PrepareResult, type Signature } from '../shared/ledger.ts'
import { DEFAULT_NETWORK, NETWORKS, networkById, type Network } from '../shared/networks.ts'
import { allowedOrigin, checkLedgerApi, checkMessage, checkPrepare, messagePayload } from '../shared/policy.ts'
import {
  AUTO_LOCK_CHOICES,
  ERR,
  PAGE_PORT,
  PROVIDER_ID,
  RpcError,
  UI_PORT,
  type Account,
  type ApprovalKind,
  type ApprovalView,
  type PageRpc,
  type SitePermission,
  type TransferDraft,
  type TransferRequest,
  type UiRequest,
  type UiResponse,
  type WalletState,
  type WorkerToPage,
} from '../shared/protocol.ts'
import {
  CHOICE_OF,
  HOLDING_V2,
  Registries,
  TRANSFER_FACTORY_V2,
  TRANSFER_INSTRUCTION_V2,
  checkAmount,
  checkIntent,
  checkMemo,
  checkReceiver,
  inputsFor,
  instrumentLabel,
  portfolioOf,
  showUnits,
  toUnits,
  transferArguments,
  type HoldingView,
  type InstructionView,
  type Portfolio,
  type TransferIntent,
} from '../shared/tokens.ts'
import { open as openVault, passphraseStrength, seal, WrongPassphrase, type SealedVault } from '../shared/vault.ts'
import { VerificationError, verifyOnboarding, verifyPrepared, type TxSummary } from '../shared/verify.ts'

const VERSION = chrome.runtime.getManifest().version
const AUTO_LOCK_ALARM = 'veltra-auto-lock'
const CLIPBOARD_ALARM = 'veltra-clear-clipboard'

// ------------------------------------------------------------ storage

interface Local {
  vault?: SealedVault
  fingerprint?: string
  publicKey?: string // raw Ed25519, base64 (public)
  accounts?: Record<string, Account>
  permissions?: Record<string, Record<string, SitePermission>> // network -> origin -> permission
  networkId?: string
  autoLockMinutes?: number
  failures?: { count: number; until: number }
}

async function local<K extends keyof Local>(...keys: K[]): Promise<Pick<Local, K>> {
  return (await chrome.storage.local.get(keys)) as Pick<Local, K>
}
const setLocal = (v: Partial<Local>) => chrome.storage.local.set(v)

chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {})

async function secretKey(): Promise<Uint8Array | undefined> {
  const { sk } = (await chrome.storage.session.get('sk')) as { sk?: string }
  return sk ? fromBase64(sk) : undefined
}

async function lock() {
  drafts.clear()
  await chrome.storage.session.remove('sk')
  await chrome.alarms.clear(AUTO_LOCK_ALARM)
  await broadcastStatus()
}

async function armAutoLock() {
  const { autoLockMinutes = 15 } = await local('autoLockMinutes')
  await chrome.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: autoLockMinutes })
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === AUTO_LOCK_ALARM) void lock()
  if (a.name === CLIPBOARD_ALARM) void clearClipboard()
})

// A copied recovery phrase is overwritten a minute later, through an offscreen
// document (the worker has no clipboard). Runs even if the popup has closed.
async function clearClipboard() {
  try {
    const url = chrome.runtime.getURL('offscreen.html')
    const open = await chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType], documentUrls: [url] })
    if (!open?.length) await chrome.offscreen.createDocument({ url, reasons: ['CLIPBOARD' as chrome.offscreen.Reason], justification: 'Clear the copied recovery phrase from the clipboard' })
    await chrome.runtime.sendMessage({ target: 'offscreen', op: 'clear-clipboard' })
  } catch {
    /* nothing to clear, or the browser refused: the user was warned */
  } finally {
    await chrome.offscreen.closeDocument().catch(() => {})
  }
}

// ------------------------------------------------------------ unlocking

// After 5 wrong passphrases, each further try waits longer (2 s, 4 s, ... up
// to 5 minutes). Stored, so closing the popup does not reset it.
function backoffMs(count: number): number {
  return count < 5 ? 0 : Math.min(300_000, 2000 * 2 ** (count - 5))
}

async function unlock(passphrase: string) {
  const { vault, failures } = await local('vault', 'failures')
  if (!vault) throw new Error('No wallet yet')
  if (failures && failures.until > Date.now()) throw new Error(`Too many tries. Wait ${Math.ceil((failures.until - Date.now()) / 1000)} s.`)
  let mnemonic: string
  try {
    mnemonic = await openVault(vault, passphrase)
  } catch (e) {
    if (e instanceof WrongPassphrase) {
      const count = (failures?.count ?? 0) + 1
      await setLocal({ failures: { count, until: Date.now() + backoffMs(count) } })
    }
    throw e
  }
  const sk = deriveSecretKey(mnemonic)
  await chrome.storage.session.set({ sk: toBase64(sk) })
  wipe(sk)
  await setLocal({ failures: { count: 0, until: 0 } })
  await armAutoLock()
  await broadcastStatus()
}

// ------------------------------------------------------------ state

async function activeNetwork(): Promise<Network> {
  const { networkId } = await local('networkId')
  return networkById(networkId ?? DEFAULT_NETWORK) ?? NETWORKS[0]
}

async function accountOn(networkId: string): Promise<Account | undefined> {
  const { accounts } = await local('accounts')
  return accounts?.[networkId]
}

async function permissionFor(origin: string, networkId: string): Promise<SitePermission | undefined> {
  const { permissions } = await local('permissions')
  return permissions?.[networkId]?.[origin]
}

async function walletState(): Promise<WalletState> {
  const l = await local('vault', 'fingerprint', 'accounts', 'permissions', 'networkId', 'autoLockMinutes', 'failures')
  const networkId = l.networkId ?? DEFAULT_NETWORK
  return {
    hasVault: !!l.vault,
    unlocked: !!(await secretKey()),
    fingerprint: l.fingerprint,
    networkId,
    account: l.accounts?.[networkId],
    accounts: l.accounts ?? {},
    permissions: l.permissions?.[networkId] ?? {},
    autoLockMinutes: l.autoLockMinutes ?? 15,
    lockedUntil: l.failures && l.failures.until > Date.now() ? l.failures.until : undefined,
  }
}

// ------------------------------------------------------------ sites

const pagePorts = new Map<chrome.runtime.Port, string>() // port -> origin

function portOrigin(port: chrome.runtime.Port): string | undefined {
  // only the top frame of a tab, and only origins the wallet serves
  if (port.sender?.frameId !== 0 || !port.sender.tab) return undefined
  const origin = port.sender.origin
  return allowedOrigin(origin) ? origin : undefined
}

function post(port: chrome.runtime.Port, msg: WorkerToPage) {
  try {
    port.postMessage(msg)
  } catch {
    pagePorts.delete(port)
  }
}

function emitTo(origin: string, event: Extract<WorkerToPage, { kind: 'event' }>['event'], params: unknown) {
  for (const [port, o] of pagePorts) if (o === origin) post(port, { kind: 'event', event, params })
}

async function statusFor(origin: string) {
  const net = await activeNetwork()
  const connected = !!(await permissionFor(origin, net.id)) && !!(await accountOn(net.id))
  return {
    provider: { id: PROVIDER_ID, version: VERSION, providerType: 'browser' as const },
    connection: {
      isConnected: connected,
      ...(connected ? {} : { reason: 'not connected' }),
      isNetworkConnected: net.enabled,
      ...(net.enabled ? {} : { networkReason: net.note ?? 'unavailable' }),
    },
    // CIP-0103 has no 'locked' state: a locked wallet stays connected and
    // asks to be unlocked in the approval window
    network: { networkId: net.id },
  }
}

async function walletsFor(origin: string) {
  const net = await activeNetwork()
  const acc = await accountOn(net.id)
  if (!acc || !(await permissionFor(origin, net.id))) return []
  const { fingerprint, publicKey } = await local('fingerprint', 'publicKey')
  return [
    {
      primary: true,
      partyId: acc.partyId,
      status: 'allocated' as const,
      hint: acc.hint,
      publicKey: publicKey ?? '',
      namespace: fingerprint ?? '',
      networkId: net.id,
      signingProviderId: PROVIDER_ID,
    },
  ]
}

async function broadcastStatus() {
  const origins = new Set(pagePorts.values())
  for (const origin of origins) {
    emitTo(origin, 'statusChanged', await statusFor(origin))
    emitTo(origin, 'accountsChanged', await walletsFor(origin))
  }
}

// ------------------------------------------------------------ approvals

interface Pending extends ApprovalView {
  resolve: (approved: boolean) => void
  windowId?: number
  extra?: unknown
}

const pending = new Map<string, Pending>()

async function approve(kind: ApprovalKind, origin: string, data: unknown, extra?: unknown): Promise<boolean> {
  for (const p of pending.values()) if (p.origin === origin) throw new RpcError(ERR.resourceUnavailable, 'Another request from this site is waiting for approval')
  if (pending.size >= 4) throw new RpcError(ERR.resourceUnavailable, 'Too many requests are waiting for approval')
  const net = await activeNetwork()
  const account = await accountOn(net.id)
  const id = crypto.randomUUID()
  const decision = new Promise<boolean>((resolve) => {
    pending.set(id, { id, kind, origin, networkId: net.id, partyId: account?.partyId, data, createdAt: Date.now(), resolve, extra })
  })
  const win = await chrome.windows.create({ url: chrome.runtime.getURL(`popup.html#/approve/${id}`), type: 'popup', width: 380, height: 660, focused: true })
  const p = pending.get(id)
  if (p) p.windowId = win?.id
  // a request nobody answers is refused after 10 minutes
  const timer = setTimeout(() => settle(id, false), 10 * 60_000)
  try {
    return await decision
  } finally {
    clearTimeout(timer)
  }
}

function settle(id: string, approved: boolean) {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  p.resolve(approved)
  if (p.windowId !== undefined) chrome.windows.remove(p.windowId).catch(() => {})
}

// closing the approval window is a refusal
chrome.windows.onRemoved.addListener((windowId) => {
  for (const p of pending.values()) if (p.windowId === windowId) settle(p.id, false)
})

// ------------------------------------------------------------ signing

function signatureOver(hash: Uint8Array, sk: Uint8Array, fingerprint: string): Signature {
  return { format: 'SIGNATURE_FORMAT_CONCAT', signature: toBase64(sign(hash, sk)), signedBy: fingerprint, signingAlgorithmSpec: 'SIGNING_ALGORITHM_SPEC_ED25519' }
}

async function requireKey(): Promise<{ sk: Uint8Array; fingerprint: string }> {
  const sk = await secretKey()
  if (!sk) throw new RpcError(ERR.unauthorized, 'The wallet is locked')
  const fingerprint = fingerprintOf(publicKeyOf(sk))
  await armAutoLock()
  return { sk, fingerprint }
}

// Becomes a party on a network: the node proposes the topology, the wallet
// checks every transaction and the multi-hash, then signs.
async function join(networkId: string): Promise<Account> {
  const net = networkById(networkId)
  if (!net) throw new Error('Unknown network')
  const existing = await accountOn(networkId)
  if (existing) return existing
  const { sk, fingerprint } = await requireKey()
  try {
    const ledger = new Ledger(net)
    const pk = publicKeyOf(sk)
    const hint = `veltra-${fingerprint.slice(4, 12)}`
    const synchronizer = await ledger.synchronizerId()
    const proposal = await ledger.generateTopology(synchronizer, hint, {
      format: 'CRYPTO_KEY_FORMAT_DER_X509_SUBJECT_PUBLIC_KEY_INFO',
      keyData: toBase64(spkiOf(pk)),
      keySpec: 'SIGNING_KEY_SPEC_EC_CURVE25519',
    })
    const check = await verifyOnboarding({ partyHint: hint, publicKey: pk, fingerprint, ...proposal })
    const { partyId } = await ledger.allocate(synchronizer, proposal.topologyTransactions, signatureOver(check.multiHash, sk, fingerprint))
    if (partyId !== check.partyId) throw new VerificationError('The node allocated a different party')
    const account: Account = { networkId, partyId, hint, hosting: check.hosting, createdAt: Date.now() }
    const { accounts = {} } = await local('accounts')
    await setLocal({ accounts: { ...accounts, [networkId]: account } })
    await broadcastStatus()
    return account
  } finally {
    wipe(sk)
  }
}

// ------------------------------------------------------------ site requests (CIP-0103)

const METHODS = new Set(['status', 'isConnected', 'connect', 'disconnect', 'getActiveNetwork', 'listAccounts', 'getPrimaryAccount', 'prepareExecute', 'prepareExecuteAndWait', 'signMessage', 'ledgerApi'])

async function connected(origin: string): Promise<{ net: Network; account: Account }> {
  const net = await activeNetwork()
  const account = await accountOn(net.id)
  if (!account || !(await permissionFor(origin, net.id))) throw new RpcError(ERR.unauthorized, 'This site is not connected to Veltra Wallet')
  return { net, account }
}

async function handleRpc(origin: string, msg: PageRpc): Promise<unknown> {
  if (!METHODS.has(msg.method)) throw new RpcError(ERR.unsupportedMethod, `Unsupported method ${msg.method.slice(0, 40)}`)
  switch (msg.method) {
    case 'status':
      return statusFor(origin)
    case 'isConnected':
      return (await statusFor(origin)).connection
    case 'getActiveNetwork':
      return { networkId: (await activeNetwork()).id }

    case 'connect': {
      const net = await activeNetwork()
      const account = await accountOn(net.id)
      if (!(await permissionFor(origin, net.id))) {
        const ok = await approve('connect', origin, { networkLabel: net.label, hasAccount: !!account })
        if (!ok) throw new RpcError(ERR.userRejected, 'The user rejected the connection')
        const after = await accountOn(net.id)
        if (!after) throw new RpcError(ERR.disconnected, `Veltra Wallet has no party on ${net.label} yet`)
        const { permissions = {} } = await local('permissions')
        await setLocal({ permissions: { ...permissions, [net.id]: { ...(permissions[net.id] ?? {}), [origin]: { origin, connectedAt: Date.now() } } } })
      }
      const status = await statusFor(origin)
      emitTo(origin, 'statusChanged', status)
      emitTo(origin, 'accountsChanged', await walletsFor(origin))
      return status.connection
    }

    case 'disconnect': {
      const net = await activeNetwork()
      const { permissions = {} } = await local('permissions')
      const forNet = { ...(permissions[net.id] ?? {}) }
      delete forNet[origin]
      await setLocal({ permissions: { ...permissions, [net.id]: forNet } })
      emitTo(origin, 'statusChanged', await statusFor(origin))
      return null
    }

    case 'listAccounts':
      await connected(origin)
      return walletsFor(origin)
    case 'getPrimaryAccount': {
      await connected(origin)
      const [w] = await walletsFor(origin)
      return w
    }

    case 'ledgerApi': {
      const { net, account } = await connected(origin)
      const req = checkLedgerApi(msg.params, account.partyId)
      const res = await new Ledger(net).call(req.method, req.path, req.body)
      return { response: JSON.stringify(res) }
    }

    case 'signMessage': {
      await connected(origin)
      const message = checkMessage(msg.params)
      const ok = await approve('message', origin, { message })
      if (!ok) throw new RpcError(ERR.userRejected, 'The user rejected the signature')
      const { sk } = await requireKey()
      try {
        const signature = toBase64(sign(messagePayload(origin, message), sk))
        return { signature }
      } finally {
        wipe(sk)
      }
    }

    case 'prepareExecute':
    case 'prepareExecuteAndWait': {
      const { net, account } = await connected(origin)
      const req = checkPrepare(msg.params, account.partyId)
      const ledger = new Ledger(net)
      const prepared = await ledger.prepare({ ...req, actAs: [account.partyId] })
      const { hash, summary } = await verifyPrepared(prepared, { party: account.partyId, commandId: req.commandId })
      emitTo(origin, 'txChanged', { status: 'pending', commandId: req.commandId })
      const ok = await approve('transaction', origin, summary satisfies TxSummary)
      if (!ok) {
        emitTo(origin, 'txChanged', { status: 'failed', commandId: req.commandId, error: { code: ERR.userRejected, message: 'Rejected by the user' } })
        throw new RpcError(ERR.userRejected, 'The user rejected the transaction')
      }
      const { sk, fingerprint } = await requireKey()
      let signature: Signature
      try {
        // the hash recomputed by the wallet, never the node's
        signature = signatureOver(hash, sk, fingerprint)
      } finally {
        wipe(sk)
      }
      emitTo(origin, 'txChanged', { status: 'signed', commandId: req.commandId, payload: { signature: signature.signature, signedBy: fingerprint, party: account.partyId } })
      const run = async () => {
        try {
          const r = await ledger.executeAndWait(prepared.preparedTransaction, account.partyId, signature, prepared.hashingSchemeVersion)
          const executed = { status: 'executed' as const, commandId: req.commandId, payload: { updateId: r.updateId, completionOffset: Number(r.completionOffset) } }
          emitTo(origin, 'txChanged', executed)
          return executed
        } catch (e) {
          emitTo(origin, 'txChanged', { status: 'failed', commandId: req.commandId, error: { code: ERR.transactionRejected, message: (e as Error).message } })
          throw new RpcError(ERR.transactionRejected, (e as Error).message)
        }
      }
      if (msg.method === 'prepareExecute') {
        void run().catch(() => {})
        return null
      }
      return { tx: await run() }
    }
  }
  throw new RpcError(ERR.unsupportedMethod, 'Unsupported method')
}

function isPageRpc(m: unknown): m is PageRpc {
  if (!m || typeof m !== 'object') return false
  const r = m as Record<string, unknown>
  return r.kind === 'rpc' && (typeof r.id === 'string' || typeof r.id === 'number') && typeof r.method === 'string' && r.method.length <= 64
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === UI_PORT) {
    // approval windows keep the worker alive while the user decides
    if (!isExtensionPage(port.sender)) return port.disconnect()
    port.onMessage.addListener(() => {})
    return
  }
  if (port.name !== PAGE_PORT) return port.disconnect()
  const origin = portOrigin(port)
  if (!origin) return port.disconnect()
  pagePorts.set(port, origin)
  port.onDisconnect.addListener(() => pagePorts.delete(port))
  port.onMessage.addListener((m: unknown) => {
    if (!isPageRpc(m)) return
    handleRpc(origin, m).then(
      (result) => post(port, { kind: 'result', id: m.id, result: result ?? null }),
      (e: unknown) => {
        const err =
          e instanceof RpcError
            ? e
            : e instanceof VerificationError
              ? new RpcError(ERR.transactionRejected, `Refused by Veltra Wallet: ${e.message}`)
              : e instanceof LedgerError
                ? new RpcError(ERR.transactionRejected, e.message)
                : new RpcError(ERR.internal, 'Internal wallet error')
        post(port, { kind: 'error', id: m.id, error: err.toJSON() })
      },
    )
  })
})

// ------------------------------------------------------------ balances and transfers (the wallet's own)

// A prepared transfer lives here, in the worker's memory only, until the user
// confirms it in the popup or it expires. The popup only ever sees its id and
// the summary the wallet decoded itself.
interface Draft {
  view: TransferDraft
  networkId: string
  party: string
  prepared: PrepareResult
  hash: Uint8Array
}

const DRAFT_TTL_MS = 3 * 60_000
const drafts = new Map<string, Draft>()

function sweepDrafts() {
  for (const [id, d] of drafts) if (d.view.expiresAt < Date.now()) drafts.delete(id)
}

async function ownAccount(): Promise<{ net: Network; account: Account }> {
  const net = await activeNetwork()
  const account = await accountOn(net.id)
  if (!account) throw new Error(`No party on ${net.label} yet`)
  return { net, account }
}

async function readTokens(net: Network, party: string) {
  const ledger = new Ledger(net)
  const [holdings, instructions] = await Promise.all([
    ledger.activeInterface<HoldingView>(party, HOLDING_V2),
    ledger.activeInterface<InstructionView>(party, TRANSFER_INSTRUCTION_V2),
  ])
  return { ledger, holdings, instructions }
}

async function portfolio(): Promise<Portfolio> {
  const { net, account } = await ownAccount()
  const registries = new Registries(net)
  const [{ holdings, instructions }, dso] = await Promise.all([readTokens(net, account.partyId), registries.dso()])
  const relay = !!net.registryRelay
  return portfolioOf(account.partyId, net.id, holdings, instructions, dso, (i) => relay || (!!dso && i.admin === dso))
}

async function prepareTransfer(req: TransferRequest): Promise<TransferDraft> {
  sweepDrafts()
  if (drafts.size >= 8) throw new Error('Too many transfers are waiting; confirm or cancel one first')
  await requireKey().then(({ sk }) => wipe(sk)) // locked wallets prepare nothing
  const { net, account } = await ownAccount()
  const me = account.partyId
  const registries = new Registries(net)
  const { ledger, holdings, instructions } = await readTokens(net, me)
  const dso = await registries.dso()

  let intent: TransferIntent
  let label: string
  let amount: string
  let counterparty: string | null
  let command: unknown
  let disclosed: unknown[]

  if (req?.kind === 'send') {
    const instrument = req.instrument
    if (!instrument || typeof instrument.admin !== 'string' || typeof instrument.id !== 'string') throw new Error('Pick a token')
    const inputs = inputsFor(me, holdings, instrument)
    if (!inputs.cids.length) throw new Error('You hold none of that token')
    if (inputs.cids.length > 100) throw new Error('Too many holdings to send in one go; merge them first')
    intent = { kind: 'send', instrument, receiver: checkReceiver(String(req.receiver ?? ''), me), amount: checkAmount(String(req.amount ?? ''), inputs.total), memo: checkMemo(String(req.memo ?? '')) }
    const args = transferArguments(me, intent, inputs.cids)
    const factory = await registries.transferFactory(instrument.admin, args)
    command = { ExerciseCommand: { templateId: TRANSFER_FACTORY_V2, contractId: factory.factoryId, choice: 'TransferFactory_Transfer', choiceArgument: { ...args, extraArgs: factory.extraArgs } } }
    disclosed = factory.disclosed
    label = instrumentLabel(instrument, dso)
    amount = showUnits(toUnits(intent.amount))
    counterparty = intent.receiver
  } else if (req && (req.kind === 'accept' || req.kind === 'reject' || req.kind === 'withdraw')) {
    const row = instructions.find((i) => i.contractId === req.instructionId)
    if (!row) throw new Error('That transfer is no longer pending')
    const t = row.view.transfer
    const incoming = t.receiver.owner === me && t.sender.owner !== me
    const outgoing = t.sender.owner === me && t.receiver.owner !== me
    if (req.kind === 'withdraw' ? !outgoing : !incoming) throw new Error('That is not a transfer you can answer that way')
    intent = { kind: req.kind, instructionId: row.contractId }
    const ctx = await registries.transferChoice(t.instrumentId.admin, row.contractId, req.kind)
    command = { ExerciseCommand: { templateId: TRANSFER_INSTRUCTION_V2, contractId: row.contractId, choice: CHOICE_OF[req.kind], choiceArgument: { actors: [me], extraArgs: ctx.extraArgs } } }
    disclosed = ctx.disclosed
    label = instrumentLabel(t.instrumentId, dso)
    amount = showUnits(toUnits(t.amount))
    counterparty = incoming ? t.sender.owner : t.receiver.owner
  } else {
    throw new Error('Unknown transfer request')
  }

  const commandId = `veltra-wallet-${intent.kind}-${crypto.randomUUID()}`
  const prepared = await ledger.prepare({ commandId, commands: [command], actAs: [me], readAs: [me], disclosedContracts: disclosed })
  const { hash, summary } = await verifyPrepared(prepared, { party: me, commandId })
  checkIntent(summary, intent, me)
  const view: TransferDraft = { id: crypto.randomUUID(), request: intent, label, amount, counterparty, summary, expiresAt: Date.now() + DRAFT_TTL_MS }
  drafts.set(view.id, { view, networkId: net.id, party: me, prepared, hash })
  return view
}

async function confirmTransfer(id: string): Promise<{ updateId: string }> {
  sweepDrafts()
  const d = drafts.get(id)
  if (!d) throw new Error('This transfer expired; prepare it again')
  drafts.delete(id) // one try only
  const { net, account } = await ownAccount()
  if (net.id !== d.networkId || account.partyId !== d.party) throw new Error('The network changed; prepare the transfer again')
  const { sk, fingerprint } = await requireKey()
  let signature: Signature
  try {
    signature = signatureOver(d.hash, sk, fingerprint)
  } finally {
    wipe(sk)
  }
  const r = await new Ledger(net).executeAndWait(d.prepared.preparedTransaction, d.party, signature, d.prepared.hashingSchemeVersion)
  return { updateId: r.updateId }
}

// ------------------------------------------------------------ extension pages

function isExtensionPage(sender: chrome.runtime.MessageSender | undefined): boolean {
  return !!sender && sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''))
}

async function handleUi(req: UiRequest): Promise<unknown> {
  switch (req.op) {
    case 'state':
      return walletState()
    case 'create': {
      const { vault } = await local('vault')
      if (vault) throw new Error('A wallet already exists')
      if (!isValidMnemonic(req.mnemonic)) throw new Error('That recovery phrase is not valid')
      if (!passphraseStrength(req.passphrase).ok) throw new Error('Choose a stronger passphrase')
      const mnemonic = normalizeMnemonic(req.mnemonic)
      const sealed = await seal(mnemonic, req.passphrase)
      const sk = deriveSecretKey(mnemonic)
      const pk = publicKeyOf(sk)
      await setLocal({ vault: sealed, fingerprint: fingerprintOf(pk), publicKey: toBase64(pk), accounts: {}, permissions: {}, networkId: DEFAULT_NETWORK, failures: { count: 0, until: 0 } })
      await chrome.storage.session.set({ sk: toBase64(sk) })
      wipe(sk)
      await armAutoLock()
      return walletState()
    }
    case 'unlock':
      await unlock(req.passphrase)
      return walletState()
    case 'lock':
      await lock()
      return walletState()
    case 'join':
      return join(req.networkId)
    case 'setNetwork': {
      if (!networkById(req.networkId)) throw new Error('Unknown network')
      await setLocal({ networkId: req.networkId })
      await broadcastStatus()
      return walletState()
    }
    case 'setAutoLock': {
      if (!(AUTO_LOCK_CHOICES as readonly number[]).includes(req.minutes)) throw new Error('Unsupported auto-lock time')
      await setLocal({ autoLockMinutes: req.minutes })
      if (await secretKey()) await armAutoLock()
      return walletState()
    }
    case 'revoke': {
      const net = await activeNetwork()
      const { permissions = {} } = await local('permissions')
      const forNet = { ...(permissions[net.id] ?? {}) }
      delete forNet[req.origin]
      await setLocal({ permissions: { ...permissions, [net.id]: forNet } })
      emitTo(req.origin, 'statusChanged', await statusFor(req.origin))
      return walletState()
    }
    case 'reveal': {
      const { vault } = await local('vault')
      if (!vault) throw new Error('No wallet yet')
      return openVault(vault, req.passphrase)
    }
    case 'reset': {
      const { vault } = await local('vault')
      if (vault) await openVault(vault, req.passphrase) // proves the user knows it
      for (const id of [...pending.keys()]) settle(id, false)
      drafts.clear()
      await chrome.storage.session.clear()
      await chrome.storage.local.clear()
      await chrome.alarms.clear(AUTO_LOCK_ALARM)
      await broadcastStatus()
      return walletState()
    }
    case 'clipboard:clearLater':
      await chrome.alarms.create(CLIPBOARD_ALARM, { delayInMinutes: 1 })
      return true
    case 'approval:get': {
      const p = pending.get(req.id)
      if (!p) throw new Error('This request is no longer waiting')
      const { resolve: _r, windowId: _w, extra: _e, ...view } = p
      return view satisfies ApprovalView
    }
    case 'approval:decide': {
      if (!pending.has(req.id)) throw new Error('This request is no longer waiting')
      if (req.approve && !(await secretKey())) throw new Error('Unlock the wallet first')
      settle(req.id, req.approve)
      return true
    }
    case 'portfolio':
      return portfolio()
    case 'transfer:prepare':
      return prepareTransfer(req.intent)
    case 'transfer:confirm':
      return confirmTransfer(String(req.id))
    case 'transfer:discard':
      drafts.delete(String(req.id))
      return true
  }
}

chrome.runtime.onMessage.addListener((req: UiRequest, sender, reply: (r: UiResponse) => void) => {
  if (!isExtensionPage(sender) || !req || typeof req !== 'object' || typeof (req as { op?: unknown }).op !== 'string') return false
  handleUi(req).then(
    (value) => reply({ ok: true, value }),
    (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : 'Something went wrong' }),
  )
  return true
})

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') void chrome.tabs.create({ url: chrome.runtime.getURL('popup.html#/welcome') })
})
