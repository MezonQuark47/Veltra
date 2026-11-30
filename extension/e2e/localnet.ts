// End to end against a running Splice LocalNet, with the wallet's own code:
// a fresh key becomes an external party (onboarding checked by
// verifyOnboarding), then taps test Canton Coin through interactive
// submission (prepared transaction checked by verifyPrepared, signed with the
// wallet's own hash). Only the approval click is skipped.
//
//   node e2e/localnet.ts
//
// Needs LocalNet up (scripts/localnet.ps1 up). Uses LocalNet's well-known
// test credentials only.

import { Scan } from '../../shared/amulet.ts'
import { toBase64 } from '../src/shared/bytes.ts'
import { deriveSecretKey, fingerprintOf, newMnemonic, publicKeyOf, sign, spkiOf } from '../src/shared/keys.ts'
import { Ledger } from '../src/shared/ledger.ts'
import { networkById } from '../src/shared/networks.ts'
import { verifyOnboarding, verifyPrepared } from '../src/shared/verify.ts'

const step = (s: string) => console.log(`\n▸ ${s}`)
const ok = (s: string) => console.log(`  ✓ ${s}`)

const net = networkById('canton:localnet')!
const ledger = new Ledger(net)
const scan = new Scan(process.env.SCAN_URL ?? 'http://scan.localhost:4000')

step('key')
const sk = deriveSecretKey(newMnemonic())
const pk = publicKeyOf(sk)
const fingerprint = fingerprintOf(pk)
ok(`fingerprint ${fingerprint.slice(0, 16)}…`)

step('onboarding')
const synchronizer = await ledger.synchronizerId()
ok(`synchronizer ${synchronizer.slice(0, 30)}…`)
const hint = `veltra-e2e-${fingerprint.slice(4, 10)}`
const proposal = await ledger.generateTopology(synchronizer, hint, {
  format: 'CRYPTO_KEY_FORMAT_DER_X509_SUBJECT_PUBLIC_KEY_INFO',
  keyData: toBase64(spkiOf(pk)),
  keySpec: 'SIGNING_KEY_SPEC_EC_CURVE25519',
})
ok(`node proposed ${proposal.topologyTransactions.length} topology transactions for ${proposal.partyId.slice(0, 40)}…`)
const check = await verifyOnboarding({ partyHint: hint, publicKey: pk, fingerprint, ...proposal })
ok(`verified: own key, ${check.hosting.map((h) => h.permission).join('/')} hosting, multi-hash recomputed and equal`)
const { partyId } = await ledger.allocate(synchronizer, proposal.topologyTransactions, {
  format: 'SIGNATURE_FORMAT_CONCAT',
  signature: toBase64(sign(check.multiHash, sk)),
  signedBy: fingerprint,
  signingAlgorithmSpec: 'SIGNING_ALGORITHM_SPEC_ED25519',
})
if (partyId !== check.partyId) throw new Error('allocated a different party')
ok(`allocated ${partyId}`)

step('tap 25 test CC through interactive submission')
const [rules, round] = await Promise.all([scan.amuletRules(), scan.openRound()])
const commandId = `veltra-e2e-tap-${Date.now()}`
const prepared = await ledger.prepare({
  commandId,
  actAs: [partyId],
  commands: [
    {
      ExerciseCommand: {
        templateId: rules.contract.template_id,
        contractId: rules.contract.contract_id,
        choice: 'AmuletRules_DevNet_Tap',
        choiceArgument: { receiver: partyId, amount: '25.0000000000', openRound: round.contract.contract_id },
      },
    },
  ],
  disclosedContracts: [rules.disclosed, round.disclosed],
})
ok(`prepared (${prepared.hashingSchemeVersion})`)
const { hash, summary } = await verifyPrepared(prepared, { party: partyId, commandId })
ok(`verified: hash recomputed and equal, acts only as the party, ${summary.nodeCount} nodes`)
console.log(`    root: ${summary.roots[0].kind} ${summary.roots[0].template.split(':').slice(-2).join(':')} ${summary.roots[0].choice ?? ''}`)
console.log(`    highlights: ${summary.highlights.map((h) => `${h.label}=${h.value.slice(0, 24)}`).join(', ') || '(none)'}`)
const r = await ledger.executeAndWait(
  prepared.preparedTransaction,
  partyId,
  { format: 'SIGNATURE_FORMAT_CONCAT', signature: toBase64(sign(hash, sk)), signedBy: fingerprint, signingAlgorithmSpec: 'SIGNING_ALGORITHM_SPEC_ED25519' },
  prepared.hashingSchemeVersion,
)
ok(`executed, update ${r.updateId.slice(0, 24)}… at offset ${r.completionOffset}`)

step('balance')
const end = await ledger.call<{ offset: number }>('GET', '/v2/state/ledger-end')
const acs = await ledger.call<Array<{ contractEntry?: { JsActiveContract?: { createdEvent: { interfaceViews?: Array<{ viewValue?: { amount?: string; owner?: string } }> } } } }>>('POST', '/v2/state/active-contracts', {
  activeAtOffset: end.offset,
  eventFormat: {
    verbose: false,
    filtersByParty: {
      [partyId]: {
        cumulative: [{ identifierFilter: { InterfaceFilter: { value: { interfaceId: '#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding', includeInterfaceView: true, includeCreatedEventBlob: false } } } }],
      },
    },
  },
})
const amounts = acs.flatMap((e) => e.contractEntry?.JsActiveContract?.createdEvent.interfaceViews ?? []).map((v) => Number(v.viewValue?.amount ?? 0))
ok(`${amounts.length} holding(s), ${amounts.reduce((a, b) => a + b, 0)} CC`)
if (!amounts.length) throw new Error('no holding after the tap')
console.log('\nall good')
