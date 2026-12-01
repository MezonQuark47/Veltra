// A small JSON Ledger API v2 client for the calls the wallet makes. It runs
// in the service worker only. Every response is treated as untrusted input:
// what the wallet signs is always checked by verify.ts first.

import type { Network } from './networks.ts'

export class LedgerError extends Error {
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

const TIMEOUT_MS = 30_000

function b64url(s: string | Uint8Array): string {
  const bytes = typeof s === 'string' ? new TextEncoder().encode(s) : s
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// LocalNet's participants accept HS256 tokens signed with a well-known
// secret. Never used for any other kind of network.
async function localnetToken(net: Network): Promise<string> {
  if (net.kind !== 'localnet' || !net.hmacSecret || !net.ledgerUser) throw new LedgerError('No ledger credentials for this network')
  const now = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(JSON.stringify({ sub: net.ledgerUser, aud: net.audience, iat: now, exp: now + 600 }))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(net.hmacSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${head}.${body}`)))
  return `${head}.${body}.${b64url(sig)}`
}

export interface PublicKeyInput {
  format: 'CRYPTO_KEY_FORMAT_DER_X509_SUBJECT_PUBLIC_KEY_INFO'
  keyData: string
  keySpec: 'SIGNING_KEY_SPEC_EC_CURVE25519'
}

export interface Signature {
  format: 'SIGNATURE_FORMAT_CONCAT'
  signature: string
  signedBy: string
  signingAlgorithmSpec: 'SIGNING_ALGORITHM_SPEC_ED25519'
}

export interface GenerateTopologyResult {
  partyId: string
  publicKeyFingerprint: string
  topologyTransactions: string[]
  multiHash: string
}

export interface PrepareResult {
  preparedTransaction: string
  preparedTransactionHash: string
  hashingSchemeVersion: string
  costEstimation?: { totalTrafficCostEstimation?: number | string }
}

export interface PrepareParams {
  commandId: string
  commands: unknown[]
  actAs: string[]
  readAs?: string[]
  disclosedContracts?: unknown[]
  synchronizerId?: string
  packageIdSelectionPreference?: string[]
}

export class Ledger {
  readonly net: Network
  constructor(net: Network) {
    this.net = net
    if (!net.enabled || !net.ledgerUrl) throw new LedgerError(`${net.label} is not available yet`)
  }

  get userId(): string | undefined {
    return this.net.ledgerUser
  }

  private async token(): Promise<string> {
    if (this.net.kind === 'localnet') return localnetToken(this.net)
    throw new LedgerError('The Veltra node gateway is not available yet')
  }

  async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (!path.startsWith('/v2/')) throw new LedgerError('Only Ledger API v2 paths are allowed')
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
    try {
      const res = await fetch(this.net.ledgerUrl + path, {
        method,
        headers: { authorization: `Bearer ${await this.token()}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
        credentials: 'omit',
        redirect: 'error',
      })
      const text = await res.text()
      if (!res.ok) {
        let msg = text.slice(0, 400)
        try {
          const j = JSON.parse(text) as { cause?: string; code?: string }
          msg = j.cause ?? j.code ?? msg
        } catch {
          /* plain text error */
        }
        throw new LedgerError(msg || `HTTP ${res.status}`, res.status)
      }
      return (text ? JSON.parse(text) : {}) as T
    } catch (e) {
      if (e instanceof LedgerError) throw e
      throw new LedgerError(ctrl.signal.aborted ? 'The ledger did not answer in time' : `Cannot reach ${this.net.label}`)
    } finally {
      clearTimeout(timer)
    }
  }

  /** Active contracts of one party through an interface, with their views. */
  async activeInterface<V>(party: string, interfaceId: string): Promise<Array<{ contractId: string; view: V }>> {
    const end = await this.call<{ offset: number }>('GET', '/v2/state/ledger-end')
    const rows = await this.call<Array<{ contractEntry?: { JsActiveContract?: { createdEvent?: { contractId: string; interfaceViews?: Array<{ viewValue?: unknown }> } } } }>>('POST', '/v2/state/active-contracts', {
      activeAtOffset: end.offset,
      eventFormat: {
        verbose: false,
        filtersByParty: { [party]: { cumulative: [{ identifierFilter: { InterfaceFilter: { value: { interfaceId, includeInterfaceView: true, includeCreatedEventBlob: false } } } }] } },
      },
    })
    if (!Array.isArray(rows)) throw new LedgerError('Unexpected answer from the ledger')
    return rows.flatMap((r) => {
      const e = r.contractEntry?.JsActiveContract?.createdEvent
      const view = e?.interfaceViews?.[0]?.viewValue
      return e && typeof e.contractId === 'string' && view && typeof view === 'object' ? [{ contractId: e.contractId, view: view as V }] : []
    })
  }

  async synchronizerId(): Promise<string> {
    const r = await this.call<{ connectedSynchronizers?: Array<{ synchronizerId: string; synchronizerAlias?: string }> }>('GET', '/v2/state/connected-synchronizers')
    const list = r.connectedSynchronizers ?? []
    const id = (list.find((s) => s.synchronizerAlias === 'global') ?? list[0])?.synchronizerId
    if (!id) throw new LedgerError('The participant is not connected to a synchronizer')
    return id
  }

  generateTopology(synchronizer: string, partyHint: string, publicKey: PublicKeyInput) {
    return this.call<GenerateTopologyResult>('POST', '/v2/parties/external/generate-topology', {
      synchronizer,
      partyHint,
      publicKey,
      localParticipantObservationOnly: false,
      otherConfirmingParticipantUids: [],
      observingParticipantUids: [],
    })
  }

  allocate(synchronizer: string, transactions: string[], multiHashSignature: Signature) {
    return this.call<{ partyId: string }>('POST', '/v2/parties/external/allocate', {
      synchronizer,
      onboardingTransactions: transactions.map((transaction) => ({ transaction })),
      multiHashSignatures: [multiHashSignature],
      waitForAllocation: true,
      // LocalNet: the wallet's ledger user may then prepare and execute for it
      ...(this.userId ? { userId: this.userId } : {}),
    })
  }

  async prepare(p: PrepareParams) {
    // the reference marks it optional, but Canton 3.5 nodes require it
    const synchronizerId = p.synchronizerId ?? (await this.synchronizerId())
    return this.call<PrepareResult>('POST', '/v2/interactive-submission/prepare', {
      ...(this.userId ? { userId: this.userId } : {}),
      commandId: p.commandId,
      commands: p.commands,
      actAs: p.actAs,
      readAs: p.readAs ?? [],
      disclosedContracts: p.disclosedContracts ?? [],
      synchronizerId,
      packageIdSelectionPreference: p.packageIdSelectionPreference ?? [],
      hashingSchemeVersion: 'HASHING_SCHEME_VERSION_V2',
      verboseHashing: false,
    })
  }

  executeAndWait(preparedTransaction: string, party: string, signature: Signature, hashingSchemeVersion: string) {
    return this.call<{ updateId: string; completionOffset: number }>('POST', '/v2/interactive-submission/executeAndWait', {
      preparedTransaction,
      partySignatures: { signatures: [{ party, signatures: [signature] }] },
      // required by Canton 3.5 nodes; the same command id is not run twice within 5 minutes
      deduplicationPeriod: { DeduplicationDuration: { value: { seconds: 300, nanos: 0 } } },
      submissionId: crypto.randomUUID(),
      hashingSchemeVersion,
      ...(this.userId ? { userId: this.userId } : {}),
    })
  }
}
