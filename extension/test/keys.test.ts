import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromHex, toBase64, toHex } from '../src/shared/bytes.ts'
import { deriveSecretKey, fingerprintOf, isValidMnemonic, newMnemonic, publicKeyOf, rawKeyOf, sign, slip10Ed25519, spkiOf, verify } from '../src/shared/keys.ts'

// SLIP-0010 test vector 1 for ed25519 (github.com/satoshilabs/slips, slip-0010.md)
const SEED = fromHex('000102030405060708090a0b0c0d0e0f')

test('SLIP-0010 ed25519 vector 1: master key', () => {
  assert.equal(toHex(slip10Ed25519(SEED, [])), '2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7')
})

test("SLIP-0010 ed25519 vector 1: m/0'", () => {
  assert.equal(toHex(slip10Ed25519(SEED, [0])), '68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3')
})

test("SLIP-0010 ed25519 vector 1: m/0'/1'/2'/2'/1000000000'", () => {
  const sk = slip10Ed25519(SEED, [0, 1, 2, 2, 1000000000])
  assert.equal(toHex(sk), '8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793')
  // SLIP-0010 lists the public key with a 0x00 prefix
  assert.equal(toHex(publicKeyOf(sk)), '3c24da049451555d51a7014a37337aa4e12d41e485abccfa46b47dfb2af54b7a')
})

test('a recovery phrase always gives the same key, and a new one is valid', () => {
  const m = newMnemonic()
  assert.equal(m.split(' ').length, 24)
  assert.ok(isValidMnemonic(m))
  assert.deepEqual(deriveSecretKey(m), deriveSecretKey(`  ${m.toUpperCase()}  `))
  assert.ok(!isValidMnemonic(m.split(' ').reverse().join(' ')) || m.split(' ').reverse().join(' ') === m)
})

test('signatures verify and the SPKI wraps the raw key', () => {
  const sk = deriveSecretKey(newMnemonic())
  const pk = publicKeyOf(sk)
  const msg = new TextEncoder().encode('hello')
  assert.ok(verify(sign(msg, sk), msg, pk))
  assert.equal(spkiOf(pk).length, 44)
  assert.deepEqual(rawKeyOf(spkiOf(pk)), pk)
})

test("the fingerprint matches Digital Asset's own implementation", async (t) => {
  let fingerprintPublicKey: ((k: string) => Promise<string>) | undefined
  try {
    ;({ fingerprintPublicKey } = await import('../../frontend/node_modules/@canton-network/core-types/dist/index.js'))
  } catch {
    return t.skip('frontend dependencies are not installed')
  }
  const pk = publicKeyOf(deriveSecretKey(newMnemonic()))
  assert.equal(fingerprintOf(pk), await fingerprintPublicKey!(toBase64(pk)))
  assert.match(fingerprintOf(pk), /^1220[0-9a-f]{64}$/)
})
