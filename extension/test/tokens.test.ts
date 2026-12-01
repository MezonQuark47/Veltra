import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkAmount, checkIntent, checkMemo, checkReceiver, inputsFor, portfolioOf, showUnits, toNumeric, toUnits, transferArguments, type TransferIntent } from '../src/shared/tokens.ts'
import type { TxNodeView, TxSummary } from '../src/shared/verify.ts'

const FP = '1220' + 'ab'.repeat(32)
const ME = `veltra-me::${FP}`
const BOB = `bob::1220${'cd'.repeat(32)}`
const EVE = `eve::1220${'ef'.repeat(32)}`
const DSO = `DSO::1220${'11'.repeat(32)}`
const CC = { admin: DSO, id: 'Amulet' }
const TT = { admin: `token-admin::1220${'22'.repeat(32)}`, id: 'USDx' }

const holding = (cid: string, owner: string, instrumentId: typeof CC, amount: string, lock: unknown = null) => ({ contractId: cid, view: { account: { owner }, instrumentId, amount, lock } })
const instruction = (cid: string, sender: string, receiver: string, amount: string, memo?: string) => ({
  contractId: cid,
  view: { transfer: { sender: { owner: sender }, receiver: { owner: receiver }, amount, instrumentId: CC, executeBefore: '2030-01-01T00:00:00Z', meta: { values: (memo ? { 'splice.lfdecentralizedtrust.org/reason': memo } : {}) as Record<string, string> } } },
})

test('amounts are exact integers of 1e-10, never floats', () => {
  assert.equal(toUnits('0.1') + toUnits('0.2'), toUnits('0.3'))
  assert.equal(toNumeric(toUnits('12.5')), '12.5000000000')
  assert.equal(showUnits(toUnits('12.5000000000')), '12.5')
  assert.equal(showUnits(toUnits('100')), '100')
  assert.throws(() => toUnits('1e3'))
  assert.throws(() => toUnits('-1'))
  assert.throws(() => toUnits('0.12345678901'))
})

test('the amount must be positive and at most what is spendable', () => {
  assert.equal(checkAmount('2.5', toUnits('10')), '2.5000000000')
  assert.equal(checkAmount('10', toUnits('10')), '10.0000000000')
  assert.throws(() => checkAmount('10.0000000001', toUnits('10')), /More than/)
  assert.throws(() => checkAmount('0', toUnits('10')), /more than zero/)
  assert.throws(() => checkAmount('abc', toUnits('10')))
})

test('the receiver must be a full party id and not the sender', () => {
  assert.equal(checkReceiver(`  ${BOB} `, ME), BOB)
  assert.throws(() => checkReceiver(ME, ME), /own party/)
  assert.throws(() => checkReceiver('bob', ME))
  assert.throws(() => checkReceiver('bob::1220abcd', ME))
  assert.throws(() => checkReceiver(`bob::1220${'CD'.repeat(32)}`, ME))
})

test('memos are short and have no hidden characters', () => {
  assert.equal(checkMemo(' rent '), 'rent')
  assert.throws(() => checkMemo('pay‮evil'))
  assert.throws(() => checkMemo('x'.repeat(141)))
})

test('the portfolio adds up own holdings per token, locked apart, and splits transfers by direction', () => {
  const p = portfolioOf(
    ME,
    'canton:localnet',
    [holding('h1', ME, CC, '10.0000000000'), holding('h2', ME, CC, '2.5'), holding('h3', ME, CC, '4', { holders: [] }), holding('h4', BOB, CC, '999'), holding('h5', ME, TT, '7')],
    [instruction('i1', BOB, ME, '3', 'for lunch'), instruction('i2', ME, EVE, '1'), instruction('i3', BOB, EVE, '5'), instruction('i4', ME, BOB, '1', 'bad​memo')],
    DSO,
    (i) => i.admin === DSO,
  )
  assert.deepEqual(
    p.assets.map((a) => [a.label, a.amount, a.locked, a.holdings, a.sendable]),
    [
      ['CC', '12.5', '4', 3, true],
      ['USDx', '7', '0', 1, false],
    ],
  )
  assert.deepEqual(p.incoming.map((i) => [i.cid, i.amount, i.memo]), [['i1', '3', 'for lunch']])
  assert.deepEqual(p.outgoing.map((i) => [i.cid, i.memo]), [['i2', undefined], ['i4', undefined]])
})

test('a transfer spends only own unlocked holdings of that token', () => {
  const rows = [holding('h1', ME, CC, '10'), holding('h2', ME, CC, '1', { x: 1 }), holding('h3', BOB, CC, '5'), holding('h4', ME, TT, '3')]
  const r = inputsFor(ME, rows, CC)
  assert.deepEqual(r.cids, ['h1'])
  assert.equal(r.total, toUnits('10'))
  const args = transferArguments(ME, { kind: 'send', instrument: CC, receiver: BOB, amount: '1.0000000000', memo: 'hi' }, r.cids, 1_000_000)
  assert.equal(args.transfer.receiver.owner, BOB)
  assert.deepEqual(args.actors, [ME])
  assert.equal(args.transfer.meta.values['splice.lfdecentralizedtrust.org/reason'], 'hi')
})

const node = (choice: string, argument: unknown, actingParties = [ME]): TxNodeView => ({ kind: 'exercise', template: 'splice-amulet:Splice.AmuletRules:ExternalPartyAmuletRules', choice, actingParties, signatories: [DSO], argument, children: [] })
const summary = (...roots: TxNodeView[]): TxSummary => ({ actAs: [ME], commandId: 'c', synchronizerId: 's', roots, nodeCount: roots.length, parties: [ME], highlights: [], hash: '' })
const send: TransferIntent = { kind: 'send', instrument: CC, receiver: BOB, amount: '2.0000000000', memo: '' }
const transferArg = (receiver: string, amount: string, sender = ME) => ({ transfer: { sender: { owner: sender, provider: null, id: '' }, receiver: { owner: receiver, provider: null, id: '' }, amount, instrumentId: CC }, actors: [ME] })

test('a prepared send must be the transfer the user asked for', () => {
  checkIntent(summary(node('TransferFactory_Transfer', transferArg(BOB, '2.0000000000'))), send, ME)
  assert.throws(() => checkIntent(summary(node('TransferFactory_Transfer', transferArg(EVE, '2.0000000000'))), send, ME), /someone else/)
  assert.throws(() => checkIntent(summary(node('TransferFactory_Transfer', transferArg(BOB, '20.0000000000'))), send, ME), /different amount/)
  assert.throws(() => checkIntent(summary(node('TransferFactory_Transfer', transferArg(BOB, '2.0000000000', EVE))), send, ME), /not from you/)
  assert.throws(() => checkIntent(summary(node('AmuletRules_Transfer', transferArg(BOB, '2.0000000000'))), send, ME), /other than a transfer/)
  assert.throws(() => checkIntent(summary(node('TransferFactory_Transfer', transferArg(BOB, '2')), node('TransferFactory_Transfer', transferArg(EVE, '9'))), send, ME), /more than one/)
})

test('a prepared send is checked even when the node drops field labels', () => {
  // unlabelled records come out as _0, _1, ...
  const unlabelled = { _0: { _0: { _0: ME }, _1: { _0: BOB }, _2: '2.0000000000' }, _1: [ME] }
  checkIntent(summary(node('TransferFactory_Transfer', unlabelled)), send, ME)
  const wrong = { _0: { _0: { _0: ME }, _1: { _0: EVE }, _2: '2.0000000000' }, _1: [ME] }
  assert.throws(() => checkIntent(summary(node('TransferFactory_Transfer', wrong)), send, ME), /someone else/)
})

test('an answer must be the choice asked for, by the wallet’s party', () => {
  checkIntent(summary(node('TransferInstruction_Accept', {})), { kind: 'accept', instructionId: 'i1' }, ME)
  assert.throws(() => checkIntent(summary(node('TransferInstruction_Reject', {})), { kind: 'accept', instructionId: 'i1' }, ME), /different action/)
  assert.throws(() => checkIntent(summary(node('TransferInstruction_Withdraw', {}, [BOB])), { kind: 'withdraw', instructionId: 'i1' }, ME), /not be yours/)
})
