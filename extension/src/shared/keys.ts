// Keys: a BIP-39 recovery phrase, an Ed25519 signing key derived from it with
// SLIP-0010, and the public forms Canton needs (DER SubjectPublicKeyInfo and
// the namespace fingerprint).
//
// Libraries: @scure/bip39 and @noble/curves, @noble/hashes (audited, no
// dependencies). Randomness comes from crypto.getRandomValues inside them.

import { ed25519 } from '@noble/curves/ed25519.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256, sha512 } from '@noble/hashes/sha2.js'
import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { concat, int32be, toBase64, toHex, wipe } from './bytes.ts'

/**
 * The derivation path of Veltra Wallet's account 0. All levels are hardened
 * (SLIP-0010 only allows hardened Ed25519 children). Changing it would give
 * existing users a different key from the same phrase, so it is fixed.
 */
export const DERIVATION_PATH = [44, 6767, 0, 0, 0] as const
const HARDENED = 0x80000000

export function newMnemonic(): string {
  return generateMnemonic(wordlist, 256)
}

export function isValidMnemonic(m: string): boolean {
  return validateMnemonic(normalizeMnemonic(m), wordlist)
}

export function normalizeMnemonic(m: string): string {
  return m.trim().toLowerCase().split(/\s+/).join(' ')
}

export const WORDLIST: readonly string[] = wordlist

/** The 32-byte private key at DERIVATION_PATH for a recovery phrase. */
export function deriveSecretKey(mnemonic: string): Uint8Array {
  const seed = mnemonicToSeedSync(normalizeMnemonic(mnemonic))
  try {
    return slip10Ed25519(seed, DERIVATION_PATH)
  } finally {
    wipe(seed)
  }
}

/** SLIP-0010 for ed25519: every level hardened. */
export function slip10Ed25519(seed: Uint8Array, path: readonly number[]): Uint8Array {
  let I = hmac(sha512, new TextEncoder().encode('ed25519 seed'), seed)
  let key = I.slice(0, 32)
  let chain = I.slice(32)
  wipe(I)
  for (const index of path) {
    // the hardened index as 4 big-endian bytes (bitwise OR gives its int32 form)
    const data = concat(new Uint8Array([0]), key, int32be(index | HARDENED))
    I = hmac(sha512, chain, data)
    wipe(data)
    wipe(key)
    wipe(chain)
    key = I.slice(0, 32)
    chain = I.slice(32)
    wipe(I)
  }
  wipe(chain)
  return key
}

export function publicKeyOf(secretKey: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(secretKey)
}

export function sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return ed25519.sign(message, secretKey)
}

export function verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  return ed25519.verify(signature, message, publicKey, { zip215: false })
}

// DER SubjectPublicKeyInfo for an Ed25519 key (RFC 8410): a fixed 12-byte
// header and the 32 raw key bytes.
const SPKI_PREFIX = new Uint8Array([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])

export function spkiOf(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== 32) throw new Error('an Ed25519 public key has 32 bytes')
  return concat(SPKI_PREFIX, publicKey)
}

/** The raw key inside an Ed25519 SPKI, or the key itself if it is already raw. */
export function rawKeyOf(bytes: Uint8Array): Uint8Array | undefined {
  if (bytes.length === 32) return bytes
  if (bytes.length === 44 && SPKI_PREFIX.every((b, i) => bytes[i] === b)) return bytes.slice(12)
  return undefined
}

// Canton's key fingerprint: SHA-256 over (hash purpose 12, big-endian) and the
// key bytes, as a multihash (0x12 0x20 prefix), in hex. It is the namespace of
// the party, the part after '::'.
const FINGERPRINT_PURPOSE = 12

export function fingerprintOf(publicKey: Uint8Array): string {
  return toHex(concat(new Uint8Array([0x12, 0x20]), sha256(concat(int32be(FINGERPRINT_PURPOSE), publicKey))))
}

export interface PublicIdentity {
  publicKey: string // raw, base64
  spki: string // DER SPKI, base64
  fingerprint: string // hex
}

export function identityOf(secretKey: Uint8Array): PublicIdentity {
  const pk = publicKeyOf(secretKey)
  return { publicKey: toBase64(pk), spki: toBase64(spkiOf(pk)), fingerprint: fingerprintOf(pk) }
}
