// The verification rules, on transactions built here. These test the rules
// and that hashes are recomputed; that the hash purposes match Canton's is
// checked against a real node on LocalNet.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PreparedTransaction, UntypedVersionedMessage, v30_topology, v31_topology } from '@canton-network/core-ledger-proto'
import { computeMultiHashForTopology, computeSha256CantonHash, hashPreparedTransaction } from '@canton-network/core-tx-visualizer'
import { toBase64 } from '../src/shared/bytes.ts'
import { deriveSecretKey, fingerprintOf, newMnemonic, publicKeyOf } from '../src/shared/keys.ts'
import { verifyOnboarding, verifyPrepared } from '../src/shared/verify.ts'

const sk = deriveSecretKey(newMnemonic())
const pk = publicKeyOf(sk)
const fp = fingerprintOf(pk)
const HINT = 'veltra-test'
const PARTY = `${HINT}::${fp}`
const otherPk = publicKeyOf(deriveSecretKey(newMnemonic()))

const key = (k: Uint8Array) => ({ format: 3, publicKey: k, scheme: 0, usage: [], keySpec: 1 })

// as the node sends them: an UntypedVersionedMessage around the transaction
function topology(mapping: unknown, operation = 1, version: 30 | 31 = 30): string {
  const T = version === 31 ? v31_topology.TopologyTransaction : v30_topology.TopologyTransaction
  const data = T.toBinary(T.create({ operation, serial: 1, mapping: { mapping } as never }) as never)
  return toBase64(UntypedVersionedMessage.toBinary(UntypedVersionedMessage.create({ wrapper: { oneofKind: 'data', data }, version })))
}

// Canton 3.5 (protocol 31): one transaction, the signing key inside the hosting mapping
const v31Txs = (o: { permission?: number; signingKey?: Uint8Array | null } = {}) => [
  topology(
    {
      oneofKind: 'partyToParticipant',
      partyToParticipant: {
        party: PARTY,
        threshold: 1,
        participants: [{ participantUid: 'participant::1220cc', permission: o.permission ?? 2, state: 3 }],
        ...(o.signingKey === null ? {} : { partySigningKeys: { keys: [key(o.signingKey ?? pk)], threshold: 1 } }),
      },
    },
    1,
    31,
  ),
]

const goodTxs = (permission = 2, keyFor = pk) => [
  topology({ oneofKind: 'namespaceDelegation', namespaceDelegation: { namespace: fp, targetKey: key(keyFor), isRootDelegation: true, restriction: { oneofKind: undefined } } }),
  topology({ oneofKind: 'partyToKeyMapping', partyToKeyMapping: { party: PARTY, threshold: 1, signingKeys: [key(keyFor)] } }),
  topology({ oneofKind: 'partyToParticipant', partyToParticipant: { party: PARTY, threshold: 1, participants: [{ participantUid: 'participant::1220cc', permission }] } }),
]

async function multiHashOf(txs: string[]): Promise<string> {
  const hashes = await Promise.all(txs.map((t) => computeSha256CantonHash(11, Uint8Array.from(atob(t), (c) => c.charCodeAt(0)))))
  return toBase64(await computeSha256CantonHash(55, await computeMultiHashForTopology(hashes)))
}

async function onboarding(txs: string[], over: Record<string, unknown> = {}) {
  return verifyOnboarding({ partyHint: HINT, publicKey: pk, fingerprint: fp, partyId: PARTY, publicKeyFingerprint: fp, topologyTransactions: txs, multiHash: await multiHashOf(txs), ...over })
}

test('an honest onboarding proposal passes and the hash is the wallet’s own', async () => {
  const txs = goodTxs()
  const r = await onboarding(txs)
  assert.equal(r.partyId, PARTY)
  assert.equal(toBase64(r.multiHash), await multiHashOf(txs))
  assert.deepEqual(r.hosting, [{ participantUid: 'participant::1220cc', permission: 'confirmation' }])
})

test('the Canton 3.5 single-transaction proposal passes', async () => {
  const r = await onboarding(v31Txs())
  assert.equal(r.partyId, PARTY)
  assert.deepEqual(r.hosting, [{ participantUid: 'participant::1220cc', permission: 'confirmation' }])
})

test('a Canton 3.5 proposal without this key as signer, with another key or with submission rights is refused', async () => {
  await assert.rejects(onboarding(v31Txs({ signingKey: null })), /not be signed for by this key/)
  await assert.rejects(onboarding(v31Txs({ signingKey: otherPk })), /other keys/)
  await assert.rejects(onboarding(v31Txs({ permission: 1 })), /submit for the party/)
})

test('a node may not get submission rights for the party', async () => {
  await assert.rejects(onboarding(goodTxs(1)), /submit for the party/)
})

test('a proposal naming another key or party is refused', async () => {
  await assert.rejects(onboarding(goodTxs(2, otherPk)))
  await assert.rejects(onboarding(goodTxs(), { partyId: `${HINT}::1220dead` }), /not derived from this key/)
  await assert.rejects(onboarding(goodTxs(), { publicKeyFingerprint: '1220dead' }), /different key fingerprint/)
})

test('a multi-hash that does not match the transactions is refused', async () => {
  const txs = goodTxs()
  await assert.rejects(verifyOnboarding({ partyHint: HINT, publicKey: pk, fingerprint: fp, partyId: PARTY, publicKeyFingerprint: fp, topologyTransactions: txs, multiHash: await multiHashOf(txs.slice(1)) }), /does not match/)
})

test('unexpected mappings and removals are refused', async () => {
  const txs = [...goodTxs(), topology({ oneofKind: 'vettedPackages', vettedPackages: { participantUid: 'p', packages: [] } })]
  await assert.rejects(onboarding(txs), /Unexpected topology mapping/)
  const removal = goodTxs()
  removal[2] = topology({ oneofKind: 'partyToParticipant', partyToParticipant: { party: PARTY, threshold: 1, participants: [{ participantUid: 'p', permission: 2 }] } }, 2)
  await assert.rejects(onboarding(removal), /remove/)
})

// ------------------------------------------------------------ prepared transactions

function prepared(actAs: string[], commandId = 'cmd-1'): string {
  const tx = PreparedTransaction.create({
    transaction: {
      version: '2.1',
      roots: ['0'],
      nodes: [
        {
          nodeId: '0',
          versionedNode: {
            oneofKind: 'v1',
            v1: {
              nodeType: {
                oneofKind: 'create',
                create: {
                  lfVersion: '2.1',
                  contractId: '00' + 'ab'.repeat(32) + 'ca1220' + 'cd'.repeat(32),
                  packageName: 'veltra-test',
                  templateId: { packageId: 'ef'.repeat(32), moduleName: 'Test', entityName: 'Note' },
                  argument: { sum: { oneofKind: 'record', record: { fields: [{ label: 'owner', value: { sum: { oneofKind: 'party', party: PARTY } } }, { label: 'amount', value: { sum: { oneofKind: 'numeric', numeric: '12.5' } } }] } } },
                  signatories: [PARTY],
                  stakeholders: [PARTY],
                },
              },
            },
          },
        },
      ],
      nodeSeeds: [{ nodeId: 0, seed: new Uint8Array(32) }],
    },
    metadata: {
      submitterInfo: { actAs, commandId },
      synchronizerId: 'global-domain::1220ee',
      mediatorGroup: 0,
      transactionUuid: '9f0c6c3e-0000-4000-8000-000000000000',
      preparationTime: 1_700_000_000_000_000n,
      inputContracts: [],
      globalKeyMapping: [],
    },
  } as never)
  return toBase64(PreparedTransaction.toBinary(tx))
}

const scheme = 'HASHING_SCHEME_VERSION_V2'

test('a prepared transaction whose hash matches passes and gets a summary', async () => {
  const p = prepared([PARTY])
  const r = await verifyPrepared({ preparedTransaction: p, preparedTransactionHash: await hashPreparedTransaction(p, 'base64'), hashingSchemeVersion: scheme }, { party: PARTY, commandId: 'cmd-1' })
  assert.equal(r.summary.roots[0].kind, 'create')
  assert.equal(r.summary.roots[0].template, 'veltra-test:Test:Note')
  assert.deepEqual(r.summary.roots[0].argument, { owner: PARTY, amount: '12.5' })
  assert.ok(r.summary.highlights.some((h) => h.label === 'Amount' && h.value === '12.5'))
})

test('the node’s hash is checked, also when sent as hex', async () => {
  const p = prepared([PARTY])
  const hex = await hashPreparedTransaction(p, 'hex')
  await verifyPrepared({ preparedTransaction: p, preparedTransactionHash: hex, hashingSchemeVersion: scheme }, { party: PARTY, commandId: 'cmd-1' })
  const wrong = await hashPreparedTransaction(prepared([PARTY], 'cmd-2'), 'base64')
  await assert.rejects(verifyPrepared({ preparedTransaction: p, preparedTransactionHash: wrong, hashingSchemeVersion: scheme }, { party: PARTY, commandId: 'cmd-1' }), /does not match/)
})

test('a transaction acting for others, or not the requested one, is refused', async () => {
  const other = prepared([PARTY, 'someone::1220bb'])
  await assert.rejects(verifyPrepared({ preparedTransaction: other, preparedTransactionHash: await hashPreparedTransaction(other, 'base64'), hashingSchemeVersion: scheme }, { party: PARTY, commandId: 'cmd-1' }), /other parties/)
  const p = prepared([PARTY])
  await assert.rejects(verifyPrepared({ preparedTransaction: p, preparedTransactionHash: await hashPreparedTransaction(p, 'base64'), hashingSchemeVersion: scheme }, { party: PARTY, commandId: 'something-else' }), /not the one requested/)
})

test('unknown hashing schemes and undecodable transactions are refused', async () => {
  const p = prepared([PARTY])
  await assert.rejects(verifyPrepared({ preparedTransaction: p, preparedTransactionHash: 'x', hashingSchemeVersion: 'HASHING_SCHEME_VERSION_V4' }, { party: PARTY, commandId: 'cmd-1' }), /Unsupported hashing scheme/)
  await assert.rejects(verifyPrepared({ preparedTransaction: 'AAAA////', preparedTransactionHash: 'x', hashingSchemeVersion: scheme }, { party: PARTY, commandId: 'cmd-1' }))
})
