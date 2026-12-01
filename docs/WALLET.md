# Veltra Wallet

A non-custodial Canton wallet, shipped as a Chrome extension (Manifest V3). Source in
[`extension/`](../extension).

> **Status: first build.** Key handling, the vault, the CIP-0103 provider, the approval windows
> and every check below are implemented and unit-tested. Onboarding and signing are verified end to
> end against a Splice LocalNet running Canton 3.5 (`npm run e2e`): the wallet's recomputed
> onboarding multi-hash and transaction hash both match the node's, and the node accepts the
> signatures. `npm run e2e:browser` drives the built extension in a real Chromium browser against
> LocalNet: create, join, the CIP-0103 protocol with its refusals, and on the Veltra site itself:
> connect from its wallet dialog, accept test funds, add liquidity to the Veltra Pool and swap.
> DevNet, TestNet and MainNet wait for the Veltra node gateway. Not audited.

## Design goals

1. **The key never leaves the device.** No server, Veltra's included, ever receives the private key,
   the recovery phrase or the passphrase.
2. **What you sign is what you asked for.** The wallet decodes every transaction and recomputes its
   hash itself. It never signs a hash it was handed.
3. **Recoverable without Veltra.** A standard 24-word phrase restores the key anywhere.
4. **Sites get as little as possible.** One party, read-only access to it, and a signature only after
   the user approves in a window the wallet opens itself.

## Parts

```
page (any Canton dApp)
  │  window.postMessage   SPLICE_WALLET_REQUEST / RESPONSE   (the Canton dApp SDK's protocol)
  ▼
content script      relays only well-formed requests from the top frame to the worker;
                    decides nothing
inpage script       runs in the page only to announce the wallet (canton:announceProvider)
  │  runtime port      the worker learns the site's origin from Chrome, not from the message
  ▼
service worker      vault, keys, permissions, ledger calls, checks, signing
  │                 opens an approval window for every connect and signature
  ▼
approval window     shows the worker's own decoding of the request; the user decides
```

Any site that uses the Canton dApp SDK finds the wallet through the SDK's discovery
(`canton:requestProvider`), including the Veltra site, where it appears under "Browser wallet".

## Keys and storage

| | |
|---|---|
| Recovery phrase | BIP-39, 24 words (256 bits), from `crypto.getRandomValues` (`@scure/bip39`) |
| Signing key | Ed25519 at `m/44'/6767'/0'/0'/0'`, SLIP-0010 (`@noble/curves`, `@noble/hashes`); tested against SLIP-0010's own vectors |
| Party namespace | Canton's key fingerprint (SHA-256, purpose 12, multihash); tested against Digital Asset's implementation |
| Vault | The phrase under AES-256-GCM; the key from the passphrase via PBKDF2-SHA-256, 600,000 iterations, random salt; all WebCrypto. Stored in `chrome.storage.local` |
| Unlocked key | `chrome.storage.session`: memory only, readable by the worker and extension pages, never by content scripts. Cleared on lock, on auto-lock (5 to 60 minutes) and when the browser closes |
| Wrong passphrases | After 5, each try waits longer (2 s up to 5 minutes), across restarts |

The phrase is blurred until the user reveals it. It can be copied, with a warning; a minute later the
service worker overwrites the clipboard through an offscreen document, so this also happens after the
popup has closed (permissions `clipboardWrite` and `offscreen`). Windows' clipboard history keeps its
own copy, which the wallet cannot remove. Creating a wallet requires typing back three random words
of it.

## Becoming a party

1. The worker asks the node to propose the topology for a new external party
   (`/v2/parties/external/generate-topology`) with the wallet's public key.
2. Before signing, it checks every proposed transaction:
   - the party id and fingerprint are derived from this key;
   - only three kinds of mapping appear (namespace delegation, party-to-key, party-to-participant),
     all adding, none removing;
   - every key named is the wallet's own, with threshold 1;
   - **no node is given submission rights**: hosting is confirmation or observation only, so no node
     can act for the party without its key;
   - the multi-hash it recomputes from the transactions (per-transaction purpose 11, combined
     purpose 55) equals the node's.

   Transactions are decoded with the schema of the protocol version they carry: Canton 3.5 nodes
   send version 31, one party-to-participant transaction with the party's signing key inside it;
   older nodes send version 30 with separate namespace and key mappings. Either way the wallet's key
   must be the party's only signing key.
3. Only then does it sign the multi-hash and allocate the party.

## Signing

For `prepareExecute` and `prepareExecuteAndWait`:

1. The request is checked: the wallet's own party only (`actAs`, `readAs`), known command kinds,
   bounded sizes.
2. The node prepares the transaction (`/v2/interactive-submission/prepare`, hashing scheme V2).
3. The worker decodes it strictly (unknown fields refused), **recomputes the hash** with Digital
   Asset's `core-tx-hashing`, and refuses if it differs from the node's, if the transaction acts for
   any other party, or if it is not the command the site sent.
4. The approval window shows the decoded transaction: sender, receiver, amount, token, memo and
   expiry where it finds them, every step that runs, every other party involved, and the full
   transaction on request.
5. On approval the key signs **the wallet's own hash**, and the worker submits
   (`/v2/interactive-submission/executeAndWait`) and reports `txChanged` events to the site.

`signMessage` signs `"\x19Veltra Wallet signed message\nOrigin: <site>\n\n<message>"`, so a site can
never obtain a signature over a transaction hash, and a signature made for one site is useless on
another. Messages with invisible or direction-changing characters are refused.

## What a site can do

| Method | Allowed |
|---|---|
| `status`, `isConnected`, `getActiveNetwork` | Always |
| `connect` | Opens an approval window; remembered per site and network until revoked |
| `listAccounts`, `getPrimaryAccount` | Connected sites; one party |
| `ledgerApi` | Connected sites; reads only (ACS, updates, events by contract, ledger end, version, packages), filtered to the wallet's own party. No submission, party, user or admin endpoints |
| `prepareExecute`, `prepareExecuteAndWait`, `signMessage` | Connected sites; each one approved by the user |

Only https sites, or http on `localhost`, can connect. Only one request per site may wait for
approval at a time, and at most four in all. An unanswered request is refused after ten minutes, and
closing the window refuses it.

## Balances and transfers

The home screen shows the party's token-standard (V2) holdings, summed per token with locked
amounts apart, and the transfers waiting on either side. From there the user can send a token,
accept or decline a transfer offered to them, and take back one they sent that the receiver has not
taken yet.

Each of these is a choice on a registry's contract. Canton Coin's registry is Scan; other tokens go
through the network's registry relay, if it has one (on LocalNet, the Veltra operator). A token
without a reachable registry is shown but cannot be sent. Registries are not trusted:

1. The worker checks the input: a full party id that is not the sender, an amount of at most ten
   decimals and at most what is spendable, a memo without invisible characters.
2. The node prepares the transaction; the wallet decodes it and recomputes its hash, as for a site's.
3. The wallet then requires that it is the transfer the user typed: one root, the expected choice,
   the receiver, the sender and the exact amount in its argument. Only then is it shown.
4. The prepared transaction stays in the worker for three minutes; the popup only gets its id and
   the summary. Confirming signs the wallet's own hash once; locking the wallet drops it.

## Defences against the usual wallet attacks

| Attack | Defence |
|---|---|
| A site pops the approval window under the user's cursor | Buttons stay disabled for 0.9 s after the window becomes visible or focused |
| A site frames the wallet | No web-accessible resources; CSP `frame-ancestors 'none'` |
| A site claims another origin | The origin comes from Chrome's port sender; frames other than the top frame are ignored |
| Look-alike domains | Hosts are shown as Chrome parses them (punycode for IDNs); http sites are marked |
| Script injection into wallet pages | CSP `script-src 'self'`, no remote code, no `eval`, no inline scripts; React escapes all text |
| A compromised node or gateway | Hashes recomputed and transactions decoded locally; the node cannot obtain a signature over anything else |
| Stolen browser profile | The vault needs the passphrase; 600,000 PBKDF2 iterations make guessing slow |

## What it changes for Veltra

| Area | With the extension |
|---|---|
| Site | No change: it already finds CIP-0103 extensions; Veltra Wallet shows up in the connect dialog |
| Node gateway | Needed for public networks: authenticates the wallet by a signature from its key and relays topology, prepare, execute and read calls to Veltra's validator. Not built yet |
| Veltra's validator | Hosts Veltra Wallet parties with confirmation rights; sees their transactions; pays their traffic |
| Veltra's proxy | Available to Veltra Wallet users from the start, as their node is Veltra's |
| Releases | The extension is published through the Chrome Web Store; builds are reproducible from the repository |

## Building and loading

```powershell
cd extension
npm install
npm test          # keys, vault, site policy, onboarding, transaction and transfer checks
npm run e2e       # against a running LocalNet: onboarding, a signed tap of test CC, the balance
npm run e2e:browser -- --site http://localhost:5173
                  # the built extension in Edge (or $BROWSER), driven end to end; needs the
                  # operator and the site in LocalNet mode for --site
npm run build     # writes extension/dist
```

In Chrome: `chrome://extensions`, turn on Developer mode, **Load unpacked**, pick `extension/dist`.
`npm run dev:ui` serves the screens against a mock at `http://localhost:5288/preview.html`.

## Next

1. The node gateway: signed-challenge auth, rate limits, relayed calls and a registry relay.
2. DevNet, then an external security review before any MainNet release.
3. Run the browser test in CI against a LocalNet, with a send and an accept from the popup.
