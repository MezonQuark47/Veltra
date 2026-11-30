import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowedOrigin, checkLedgerApi, checkMessage, checkPrepare, messagePayload } from '../src/shared/policy.ts'

const ME = 'veltra-1::1220aa'
const OTHER = 'someone::1220bb'

test('a site may read its own party’s contracts', () => {
  const r = checkLedgerApi({ requestMethod: 'post', resource: '/v2/state/active-contracts', body: { filter: { filtersByParty: { [ME]: {} } }, activeAtOffset: 5 } }, ME)
  assert.equal(r.method, 'POST')
  assert.equal(r.path, '/v2/state/active-contracts')
  assert.deepEqual(checkLedgerApi({ requestMethod: 'get', resource: '/v2/state/ledger-end' }, ME), { method: 'GET', path: '/v2/state/ledger-end' })
})

test('a site may not read other parties or any party', () => {
  assert.throws(() => checkLedgerApi({ requestMethod: 'post', resource: '/v2/state/active-contracts', body: { filter: { filtersByParty: { [OTHER]: {} } } } }, ME))
  assert.throws(() => checkLedgerApi({ requestMethod: 'post', resource: '/v2/state/active-contracts', body: { filter: { filtersForAnyParty: {} } } }, ME))
  assert.throws(() => checkLedgerApi({ requestMethod: 'post', resource: '/v2/updates/flats', body: { updateFormat: { includeTransactions: { eventFormat: { filtersByParty: { [OTHER]: {} } } } } } }, ME))
  assert.throws(() => checkLedgerApi({ requestMethod: 'get', resource: '/v2/state/connected-synchronizers', query: { party: OTHER } }, ME))
})

test('a site may not submit, manage parties or users, or escape the API', () => {
  for (const resource of ['/v2/commands/submit-and-wait', '/v2/interactive-submission/execute', '/v2/parties', '/v2/users', '/v2/parties/external/allocate', '/v2/../admin', '/v1/query', '/v2/state/active-contracts?x=1'])
    assert.throws(() => checkLedgerApi({ requestMethod: 'post', resource, body: {} }, ME), resource)
  assert.throws(() => checkLedgerApi({ requestMethod: 'delete', resource: '/v2/state/ledger-end' }, ME))
})

test('commands may only act and read as the wallet’s party', () => {
  const cmd = { ExerciseCommand: { templateId: 'x', contractId: 'c', choice: 'C', choiceArgument: {} } }
  const ok = checkPrepare({ commands: [cmd], commandId: 'abc' }, ME)
  assert.equal(ok.commandId, 'abc')
  assert.throws(() => checkPrepare({ commands: [cmd], actAs: [OTHER] }, ME))
  assert.throws(() => checkPrepare({ commands: [cmd], actAs: [ME, OTHER] }, ME))
  assert.throws(() => checkPrepare({ commands: [cmd], readAs: [OTHER] }, ME))
  assert.throws(() => checkPrepare({ commands: [] }, ME))
  assert.throws(() => checkPrepare({ commands: [{ Evil: {} }] }, ME))
  assert.throws(() => checkPrepare({ commands: [cmd], commandId: 'a\nb' }, ME))
})

test('only https sites, or http on this machine, may connect', () => {
  assert.ok(allowedOrigin('https://app.example'))
  assert.ok(allowedOrigin('http://localhost:5173'))
  assert.ok(!allowedOrigin('http://app.example'))
  assert.ok(!allowedOrigin('chrome-extension://abc'))
  assert.ok(!allowedOrigin('file://'))
  assert.ok(!allowedOrigin(undefined))
})

test('signed messages are prefixed and bound to the site', () => {
  const a = new TextDecoder().decode(messagePayload('https://a.example', 'hi'))
  assert.ok(a.startsWith('\u0019Veltra Wallet signed message\nOrigin: https://a.example\n'))
  assert.notDeepEqual(messagePayload('https://a.example', 'hi'), messagePayload('https://b.example', 'hi'))
  // a 32-byte transaction hash can never be produced this way
  assert.ok(messagePayload('https://a.example', '').length > 32)
})

test('messages with hidden or direction-changing characters are refused', () => {
  assert.equal(checkMessage({ message: 'Sign in to Veltra\nNonce: 1' }), 'Sign in to Veltra\nNonce: 1')
  assert.throws(() => checkMessage({ message: 'pay 10\u202E01 yap' }))
  assert.throws(() => checkMessage({ message: 'a\u200Bb' }))
  assert.throws(() => checkMessage({ message: '' }))
  assert.throws(() => checkMessage({ message: 'x'.repeat(4001) }))
  assert.throws(() => checkMessage({}))
})
