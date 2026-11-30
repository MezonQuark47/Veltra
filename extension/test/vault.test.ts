import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromBase64, toBase64 } from '../src/shared/bytes.ts'
import { KDF_ITERATIONS, open, passphraseStrength, seal, WrongPassphrase } from '../src/shared/vault.ts'

const PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident'

test('a sealed vault opens with its passphrase only', async () => {
  const v = await seal(PHRASE, 'correct horse battery staple', 100_000)
  assert.equal(await open(v, 'correct horse battery staple'), PHRASE)
  await assert.rejects(open(v, 'correct horse battery stapler'), WrongPassphrase)
})

test('the ciphertext never contains the phrase and every seal is different', async () => {
  const a = await seal(PHRASE, 'pass phrase 123!', 100_000)
  const b = await seal(PHRASE, 'pass phrase 123!', 100_000)
  assert.notEqual(a.cipher.data, b.cipher.data)
  assert.notEqual(a.kdf.salt, b.kdf.salt)
  assert.ok(!JSON.stringify(a).includes('abandon'))
})

test('a tampered vault does not open', async () => {
  const v = await seal(PHRASE, 'pass phrase 123!', 100_000)
  const data = fromBase64(v.cipher.data)
  data[3] ^= 1
  await assert.rejects(open({ ...v, cipher: { ...v.cipher, data: toBase64(data) } }, 'pass phrase 123!'), WrongPassphrase)
})

test('weakened parameters are refused', async () => {
  const v = await seal(PHRASE, 'pass phrase 123!', 100_000)
  await assert.rejects(open({ ...v, kdf: { ...v.kdf, iterations: 1000 } }, 'pass phrase 123!'), /too weak/)
})

test('the default KDF is slow enough', () => {
  assert.ok(KDF_ITERATIONS >= 600_000)
})

test('weak passphrases are refused', () => {
  assert.equal(passphraseStrength('password').ok, false)
  assert.equal(passphraseStrength('aaaaaaaaaaaaaaa').ok, false)
  assert.equal(passphraseStrength('Gentle-River-Ladder-42').ok, true)
})
