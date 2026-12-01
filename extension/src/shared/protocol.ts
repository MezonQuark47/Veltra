// Messages between the parts of the extension, and the CIP-0103 error codes.
//
//   page (dApp) ── window.postMessage ──► content script ── port 'veltra-page' ──► service worker
//   extension pages (popup, approval) ── chrome.runtime.sendMessage ──► service worker
//
// The service worker trusts only what Chrome tells it about a sender (its
// origin, whether it is an extension page), never what a message claims.

export const PROVIDER_ID = 'veltra-wallet'
export const PROVIDER_NAME = 'Veltra Wallet'
export const PAGE_PORT = 'veltra-page'
export const UI_PORT = 'veltra-ui'

/** page → worker, through the content script */
export interface PageRpc {
  kind: 'rpc'
  id: string | number
  method: string
  params?: unknown
}

/** worker → page */
export type WorkerToPage =
  | { kind: 'result'; id: string | number; result: unknown }
  | { kind: 'error'; id: string | number; error: RpcErrorShape }
  | { kind: 'event'; event: 'statusChanged' | 'accountsChanged' | 'txChanged' | 'messageSignature'; params: unknown }

export interface RpcErrorShape {
  code: number
  message: string
  data?: unknown
}

// EIP-1193 / EIP-1474 codes, as CIP-0103 adopts them
export const ERR = {
  userRejected: 4001,
  unauthorized: 4100,
  unsupportedMethod: 4200,
  disconnected: 4900,
  invalidParams: -32602,
  internal: -32603,
  resourceUnavailable: -32002,
  transactionRejected: -32003,
} as const

export class RpcError extends Error {
  readonly code: number
  readonly data?: unknown
  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
  toJSON(): RpcErrorShape {
    return { code: this.code, message: this.message, ...(this.data === undefined ? {} : { data: this.data }) }
  }
}

// ------------------------------------------------------------ extension pages

export interface WalletState {
  hasVault: boolean
  unlocked: boolean
  fingerprint?: string
  networkId: string
  account?: Account
  accounts: Record<string, Account>
  permissions: Record<string, SitePermission>
  autoLockMinutes: number
  lockedUntil?: number
}

export interface Account {
  networkId: string
  partyId: string
  hint: string
  hosting: Array<{ participantUid: string; permission: string }>
  createdAt: number
}

export interface SitePermission {
  origin: string
  connectedAt: number
}

export type ApprovalKind = 'connect' | 'transaction' | 'message'

export interface ApprovalView {
  id: string
  kind: ApprovalKind
  origin: string
  networkId: string
  partyId?: string
  /** transaction: the verified summary; message: the text */
  data?: unknown
  createdAt: number
}

export type UiRequest =
  | { op: 'state' }
  | { op: 'create'; mnemonic: string; passphrase: string }
  | { op: 'unlock'; passphrase: string }
  | { op: 'lock' }
  | { op: 'join'; networkId: string }
  | { op: 'setNetwork'; networkId: string }
  | { op: 'setAutoLock'; minutes: number }
  | { op: 'revoke'; origin: string }
  | { op: 'reveal'; passphrase: string }
  | { op: 'reset'; passphrase: string }
  | { op: 'clipboard:clearLater' }
  | { op: 'approval:get'; id: string }
  | { op: 'approval:decide'; id: string; approve: boolean }
  | { op: 'portfolio' }
  | { op: 'transfer:prepare'; intent: TransferRequest }
  | { op: 'transfer:confirm'; id: string }
  | { op: 'transfer:discard'; id: string }

/** What the UI asks for; the worker checks every field before using it. */
export type TransferRequest =
  | { kind: 'send'; instrument: { admin: string; id: string }; receiver: string; amount: string; memo: string }
  | { kind: 'accept' | 'reject' | 'withdraw'; instructionId: string }

/** A transfer the node has prepared and the wallet has checked, waiting for the user's yes. */
export interface TransferDraft {
  id: string
  request: TransferRequest
  label: string
  /** for answers: the transfer being answered */
  amount: string
  counterparty: string | null
  summary: import('./verify.ts').TxSummary
  expiresAt: number
}

export type UiResponse<T = unknown> = { ok: true; value: T } | { ok: false; error: string }

export const AUTO_LOCK_CHOICES = [5, 15, 30, 60] as const
