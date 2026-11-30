// The encrypted vault: the recovery phrase, sealed with a key derived from
// the user's passphrase. PBKDF2-SHA-256 with 600,000 iterations (OWASP's
// figure for SHA-256) and a random 16-byte salt, then AES-256-GCM with a
// random 12-byte IV. Everything is WebCrypto; the passphrase-derived key is
// not extractable.
//
// The ciphertext carries a version and the parameters, so they can be raised
// later without breaking existing vaults.

import { fromBase64, toBase64 } from './bytes.ts'

export const KDF_ITERATIONS = 600_000

export interface SealedVault {
  v: 1
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string }
  cipher: { name: 'AES-256-GCM'; iv: string; data: string }
}

interface VaultContents {
  mnemonic: string
}

const AAD = new TextEncoder().encode('veltra-wallet/vault/v1')

async function passphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function seal(mnemonic: string, passphrase: string, iterations = KDF_ITERATIONS): Promise<SealedVault> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await passphraseKey(passphrase, salt, iterations)
  const plain = new TextEncoder().encode(JSON.stringify({ mnemonic } satisfies VaultContents))
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plain))
  plain.fill(0)
  return {
    v: 1,
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: toBase64(salt) },
    cipher: { name: 'AES-256-GCM', iv: toBase64(iv), data: toBase64(data) },
  }
}

export class WrongPassphrase extends Error {
  constructor() {
    super('Wrong passphrase')
  }
}

/** Opens the vault. A wrong passphrase fails GCM's authentication check. */
export async function open(vault: SealedVault, passphrase: string): Promise<string> {
  if (vault.v !== 1 || vault.kdf.name !== 'PBKDF2-SHA256' || vault.cipher.name !== 'AES-256-GCM') throw new Error('Unknown vault format')
  if (vault.kdf.iterations < 100_000) throw new Error('Vault parameters are too weak')
  const key = await passphraseKey(passphrase, fromBase64(vault.kdf.salt), vault.kdf.iterations)
  let plain: Uint8Array
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(vault.cipher.iv) as BufferSource, additionalData: AAD }, key, fromBase64(vault.cipher.data) as BufferSource))
  } catch {
    throw new WrongPassphrase()
  }
  const contents = JSON.parse(new TextDecoder().decode(plain)) as VaultContents
  plain.fill(0)
  return contents.mnemonic
}

/**
 * How strong a passphrase is, roughly: bits of entropy from its length and
 * character classes, minus a penalty for repeats. Good enough to stop the
 * obviously weak; the real defence is the slow KDF.
 */
export function passphraseStrength(p: string): { bits: number; ok: boolean; hint: string } {
  if (!p) return { bits: 0, ok: false, hint: 'Choose a passphrase' }
  let pool = 0
  if (/[a-z]/.test(p)) pool += 26
  if (/[A-Z]/.test(p)) pool += 26
  if (/[0-9]/.test(p)) pool += 10
  if (/[^a-zA-Z0-9]/.test(p)) pool += 33
  const unique = new Set(p).size
  const bits = Math.round(Math.log2(Math.max(pool, 2)) * Math.min(p.length, unique * 1.5))
  if (p.length < 10) return { bits, ok: false, hint: 'At least 10 characters' }
  if (bits < 50) return { bits, ok: false, hint: 'Too predictable: add length or variety' }
  return { bits, ok: true, hint: bits >= 80 ? 'Strong' : 'Good' }
}
