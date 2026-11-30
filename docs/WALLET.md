# Veltra Wallet

> **Status: design, in development.** Nothing on this page runs on any network yet. It is the plan
> the implementation follows, and it changes as the work does.

Veltra Wallet is a non-custodial Canton wallet built into the Veltra site. It exists so that a
first-time user can swap without installing anything, and so that Veltra can offer the same checks
on the signing side that it already runs on the pricing side.

It sits next to the wallets Veltra already supports (Loop, CIP-0103 browser wallets, the Wallet
Gateway). Nobody has to use it.

## Design goals

1. **The key never leaves the device.** No server, Veltra's included, ever receives the private key
   or anything it could be rebuilt from.
2. **What you sign is what you asked for.** The wallet decodes every transaction and recomputes its
   hash itself before signing. It does not trust the node's summary.
3. **Recoverable without Veltra.** A standard recovery phrase restores the key in a new browser, and
   the key can be exported to any tool that speaks Canton's external-party signing.
4. **No new trust for funds.** Veltra's validator hosts the party but cannot move anything: every
   transaction needs the user's signature.

## How it works

### Keys

- A 24-word recovery phrase (BIP-39) is generated in the browser from `crypto.getRandomValues`.
- The Ed25519 signing key is derived from it (SLIP-0010). Canton parties use Ed25519 namespace and
  signing keys, so no conversion is needed.
- The user writes the phrase down and confirms a few words before the wallet is created.

### Storage

- The seed is encrypted with AES-256-GCM. The encryption key comes from the user's passphrase
  through PBKDF2-SHA-256 (600,000 iterations, random salt), all in WebCrypto.
- The encrypted blob, salt and parameters are stored in the browser's IndexedDB for the Veltra
  origin. Nothing is stored server-side.
- The decrypted key lives in memory only while the wallet is unlocked and is dropped on lock, on
  tab close and after an idle timeout.

### Becoming a Canton party

The wallet is a Canton **external party**: a party whose transactions are authorised by a key held
outside the participant node.

1. The wallet sends its public key to Veltra's node gateway, which asks Veltra's validator to
   generate the party's topology transactions (Ledger API `parties/external/generate-topology`).
2. The wallet checks that the returned transactions name its own key and the expected hosting
   participant, signs their combined hash, and sends the signature back
   (`parties/external/allocate`).
3. The party exists on the network as `<hint>::<fingerprint of the user's key>`. Veltra's validator
   hosts it with confirmation rights; the namespace belongs to the user's key.
4. To receive Canton Coin and other tokens in one step, the wallet sets up a transfer pre-approval
   for the party through the validator, signed the same way.

### Signing a transaction

Every action (a swap, a transfer, accepting an incoming transfer) uses Canton's interactive
submission:

1. **Prepare.** The gateway asks the validator to prepare the transaction
   (`interactive-submission/prepare`). It returns the full prepared transaction and its hash.
2. **Verify.** In the browser, the wallet decodes the prepared transaction and checks it against
   the user's intent: the template and choice (a token-standard transfer, optionally inside
   Veltra's proxy), the sender (the user's party), the receiver (the venue's swap party), the
   instrument and the amount (the quoted swap), the expiry, and that there is nothing else in it.
   It then **recomputes the hash itself** and refuses if it differs from the node's.
3. **Sign.** The user confirms on a screen that shows the decoded transaction, not Veltra's
   description of it. The key signs the hash.
4. **Execute.** The signature goes back through the gateway (`interactive-submission/execute`),
   and the wallet follows the result as for any other wallet.

## What changes in Veltra

| Area | Today | With Veltra Wallet |
|---|---|---|
| Servers on the swap path | None (Cantex), a key forwarder (OneSwap, DevNet) | Adds the **node gateway**: a thin relay from the browser to Veltra's validator for onboarding, prepare and execute. It never sees keys. |
| Veltra's validator | Hosts Veltra's own featured party | Also **hosts every Veltra Wallet party**, with confirmation rights. Its availability now matters to users. |
| Who sees a user's activity | Veltra sees a swap only when it runs through the proxy | Veltra's validator sees **every transaction** of a Veltra Wallet party, as any hosting node does. Loop and browser-wallet users are unaffected. |
| Traffic fees | Paid by the user's wallet provider | Veltra's validator pays the traffic for its hosted parties' submissions. This is a running cost, and also traffic that counts as Veltra activity. |
| Veltra's proxy | Waits for each wallet's node to load the proxy package | Available to Veltra Wallet users at once: their hosting node is Veltra's, which has the package. |
| Content Security Policy | Cantex, Loop | Adds the gateway's address. Stays `'self'` for scripts, with no third-party code. |
| Audit scope | Pricing, guard, proxy wrapper | Adds key handling, storage, transaction decoding and hash recomputation, and the gateway. |

### The node gateway

A small server function next to the site, the only new backend:

- It holds the validator's client credentials (environment variables, never in the repository) and
  exposes four calls: generate topology, allocate party, prepare, execute.
- It accepts calls for a party only with a fresh signature from that party's key over a
  server-issued challenge, so nobody can prepare or submit in someone else's name, and the
  validator's credentials cannot be used for anything else.
- It is rate-limited per party and per address, and it logs no transaction contents.
- It cannot sign. If it is compromised, the worst it can do is refuse service or show a wrong
  transaction, which step 2 above catches before signing.

### Moving away from Veltra

Users must be able to leave without Veltra's help:

- The recovery phrase restores the key in any compatible tool.
- The party can be re-hosted on another validator. Until party migration tooling is ready on the
  networks Veltra runs on, availability depends on Veltra's validator; funds stay safe either way,
  because they cannot move without the user's key.

## Risks this adds

| Risk | Mitigation |
|---|---|
| Script injection steals the key from memory | Strict CSP (`script-src 'self'`), no third-party scripts, Trusted Types, the key kept unlocked as briefly as possible. |
| A malicious build of the site exfiltrates keys | Locked dependencies, CI dependency audit, reproducible builds with published hashes, signed releases. This is the main residual risk of any in-browser wallet and is stated plainly to users. |
| A stolen encrypted blob is brute-forced | 600,000 PBKDF2 iterations, a minimum passphrase strength, and the recovery phrase is never stored. |
| The node prepares a different transaction from the one shown | The wallet decodes the transaction and recomputes the hash locally; a mismatch refuses signing. |
| The user loses both passphrase and recovery phrase | The funds are lost. Onboarding requires confirming the phrase, and the wallet reminds the user to back it up. |
| Veltra's validator goes down | Nothing can be signed or submitted until it is back; balances are unaffected. Second validator and party re-hosting are on the roadmap. |
| Phishing sites imitating Veltra | The wallet only runs on Veltra's own origin, since IndexedDB is per origin. The signing screen shows the decoded transaction, not the page's words. |

## Build order

1. Key generation, recovery phrase, encrypted storage, lock and unlock (no network).
2. External-party onboarding on LocalNet, then DevNet.
3. Interactive submission with local decoding and hash recomputation; unit tests against
   transactions prepared by a real node.
4. Swaps through Veltra Wallet on DevNet, with and without the proxy.
5. The gateway's challenge auth and rate limits, then an external review of the wallet code before
   any MainNet use.
