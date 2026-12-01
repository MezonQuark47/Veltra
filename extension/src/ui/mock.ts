// Development only: a stand-in for the service worker, so the screens can be
// designed in a normal tab (npm run dev:ui). Never part of the extension
// build. Add ?state=locked|new|joined to the URL to start somewhere else.

import type { ApprovalView, TransferDraft, UiRequest, WalletState } from '../shared/protocol.ts'
import type { Portfolio } from '../shared/tokens.ts'
import type { TxSummary } from '../shared/verify.ts'

const PARTY = 'veltra-1a2b3c4d::12209f3a6c1d4e8b7a5f2c9d0e1b3a4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e'
const start = new URLSearchParams(location.search).get('state') ?? 'joined'

const state: WalletState = {
  hasVault: start !== 'new',
  unlocked: start === 'joined' || start === 'unjoined',
  fingerprint: PARTY.split('::')[1],
  networkId: 'canton:localnet',
  accounts: {},
  permissions: {
    'https://veltra.example': { origin: 'https://veltra.example', connectedAt: Date.now() - 86_400_000 },
    'http://localhost:5173': { origin: 'http://localhost:5173', connectedAt: Date.now() - 3_600_000 },
  },
  autoLockMinutes: 15,
}
if (start === 'joined')
  state.account = state.accounts['canton:localnet'] = {
    networkId: 'canton:localnet',
    partyId: PARTY,
    hint: 'veltra-1a2b3c4d',
    hosting: [{ participantUid: 'participant::1220ab', permission: 'confirmation' }],
    createdAt: Date.now(),
  }

const tx: TxSummary = {
  actAs: [PARTY],
  commandId: 'swap-42',
  synchronizerId: 'global-domain::1220',
  nodeCount: 3,
  parties: [PARTY, 'cantex-swap::12206ba030ccad8e', 'DSO::1220f22a8b8f2d81'],
  highlights: [
    { label: 'From', value: PARTY },
    { label: 'To', value: 'cantex-swap::12206ba030ccad8ebc6611b535ecc300698db5aa' },
    { label: 'Amount', value: '120.0000000000' },
    { label: 'Token', value: 'Amulet' },
    { label: 'Memo', value: 'USDCx' },
  ],
  roots: [
    {
      kind: 'exercise',
      template: 'splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory',
      choice: 'TransferFactory_Transfer',
      consuming: false,
      actingParties: [PARTY],
      signatories: ['DSO::1220f22a8b8f2d81'],
      argument: { transfer: { sender: PARTY, receiver: 'cantex-swap::12206ba0', amount: '120.0000000000' } },
      children: [{ kind: 'create', template: 'splice-amulet:Splice.AmuletTransferInstruction:AmuletTransferInstruction', actingParties: [], signatories: [PARTY], children: [] }],
    },
  ],
  maxRecordTime: new Date(Date.now() + 15 * 60_000).toISOString(),
  hash: 'aGFzaA==',
}

const approvals: Record<string, ApprovalView> = {
  'demo-connect': { id: 'demo-connect', kind: 'connect', origin: 'https://veltra.example', networkId: 'canton:localnet', partyId: PARTY, createdAt: Date.now() },
  'demo-tx': { id: 'demo-tx', kind: 'transaction', origin: 'https://veltra.example', networkId: 'canton:localnet', partyId: PARTY, data: tx, createdAt: Date.now() },
  'demo-msg': { id: 'demo-msg', kind: 'message', origin: 'http://localhost:5173', networkId: 'canton:localnet', partyId: PARTY, data: { message: 'Sign in to Veltra\nNonce: 8f2c1e' }, createdAt: Date.now() },
}

const DSO = 'DSO::1220f22a8b8f2d81aa00bb11cc22dd33ee44ff5566778899aabbccddeeff0011'
const BOB = 'bob-studio::1220c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b'
const portfolio: Portfolio = {
  networkId: 'canton:localnet',
  party: PARTY,
  readAt: Date.now(),
  assets: [
    { instrument: { admin: DSO, id: 'Amulet' }, label: 'CC', amount: '1284.5', locked: '120', holdings: 4, sendable: true },
    { instrument: { admin: 'token-admin::1220ab', id: 'USDx' }, label: 'USDx', amount: '310', locked: '0', holdings: 1, sendable: true },
    { instrument: { admin: 'other-issuer::1220cd', id: 'GOLDT' }, label: 'GOLDT', amount: '2.25', locked: '0', holdings: 1, sendable: false },
  ],
  incoming: [{ cid: 'in-1', instrument: { admin: DSO, id: 'Amulet' }, label: 'CC', amount: '50', sender: BOB, receiver: PARTY, executeBefore: new Date(Date.now() + 5 * 86_400_000).toISOString(), memo: 'invoice 0042' }],
  outgoing: [{ cid: 'out-1', instrument: { admin: DSO, id: 'Amulet' }, label: 'CC', amount: '120', sender: PARTY, receiver: BOB, executeBefore: new Date(Date.now() + 6 * 86_400_000).toISOString() }],
}

const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms))

export async function mock(req: UiRequest): Promise<unknown> {
  await delay()
  switch (req.op) {
    case 'state':
      return { ...state }
    case 'create':
      state.hasVault = true
      state.unlocked = true
      return { ...state }
    case 'unlock':
      if (req.passphrase !== 'correct horse battery') throw new Error('Wrong passphrase')
      state.unlocked = true
      return { ...state }
    case 'lock':
      state.unlocked = false
      return { ...state }
    case 'join':
      await delay(900)
      state.account = state.accounts[req.networkId] = { networkId: req.networkId, partyId: PARTY, hint: 'veltra-1a2b3c4d', hosting: [{ participantUid: 'p', permission: 'confirmation' }], createdAt: Date.now() }
      return state.account
    case 'setNetwork':
      state.networkId = req.networkId
      state.account = state.accounts[req.networkId]
      return { ...state }
    case 'setAutoLock':
      state.autoLockMinutes = req.minutes
      return { ...state }
    case 'revoke':
      delete state.permissions[req.origin]
      return { ...state }
    case 'reveal':
      return 'abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve acid acoustic acquire across act action actor actress actual'
    case 'reset':
      state.hasVault = false
      return { ...state }
    case 'approval:get':
      return approvals[req.id] ?? Promise.reject(new Error('This request is no longer waiting'))
    case 'approval:decide':
    case 'clipboard:clearLater':
    case 'transfer:discard':
      return true
    case 'portfolio':
      await delay(400)
      return portfolio
    case 'transfer:prepare': {
      await delay(700)
      const r = req.intent
      if (r.kind === 'send' && !/::1220[0-9a-f]{64}$/.test(r.receiver.trim())) throw new Error('That is not a Canton party id (name::1220…)')
      const pend = r.kind === 'send' ? undefined : [...portfolio.incoming, ...portfolio.outgoing].find((t) => t.cid === r.instructionId)
      const draft: TransferDraft = {
        id: crypto.randomUUID(),
        request: r,
        label: r.kind === 'send' ? 'CC' : (pend?.label ?? 'CC'),
        amount: r.kind === 'send' ? r.amount : (pend?.amount ?? '0'),
        counterparty: r.kind === 'send' ? r.receiver.trim() : r.kind === 'withdraw' ? (pend?.receiver ?? null) : (pend?.sender ?? null),
        summary: tx,
        expiresAt: Date.now() + 180_000,
      }
      return draft
    }
    case 'transfer:confirm':
      await delay(1200)
      return { updateId: '1220f00dcafe5e1f0a7b9c3d2e1f00112233445566778899' }
  }
}
