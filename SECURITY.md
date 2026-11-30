# Security

Veltra has not been audited. This page lists what you are trusting when you use it and who can see
what, so you can decide for yourself. The detailed threat model is in
[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## Reporting a vulnerability

Report it privately with GitHub's **Report a vulnerability** button on this repository's Security
tab. Please do not open a public issue.

## In one paragraph

Veltra is a web app. It prices a swap, checks that price twice and asks your wallet to sign one
token-standard transfer to a venue (Cantex on TestNet and MainNet, OneSwap on DevNet). The venue
fills it and sends the output back to your wallet. Veltra never holds your funds. With Loop or a
browser wallet it never holds your keys either; with Veltra Wallet the key lives in your browser,
encrypted, and never reaches Veltra's servers.

## What you trust, and for what

| You trust | For | What limits it |
|---|---|---|
| Your wallet | Showing you the real transfer and signing only that | Its own design. Veltra cannot sign for you. |
| The venue | Filling the transfer at its pool price and sending the output | Veltra's two price guards before signing; the 15-minute transfer expiry; on OneSwap, a minimum output with refund |
| Veltra's site | Building the transfer you asked for | Your wallet shows the transfer before you sign; strict CSP; no third-party scripts |
| Veltra's proxy (where used) | Running your transfer unchanged | It is Splice's `WalletUserProxy`, unmodified: the choice is yours to exercise, every transfer's sender must be you, and the factory call runs as your wallet prepared it |
| Veltra's validator (Veltra Wallet only) | Hosting your party and relaying your signed transactions | It cannot move funds without your signature; it can delay or refuse service |

### The price gap

Cantex fills at the pool price when your transfer arrives. Its quote is not binding and Connect has
no minimum-output field yet, so between your signature and the fill (usually seconds) the price can
still move. Veltra's guards run before signing and the transfer expires after 15 minutes, so it
cannot be filled much later at a price nobody checked. A minimum-output field would close the gap;
it has been requested from Cantex. OneSwap already supports one, and Veltra sets it from your quote
and slippage limit.

### Swap parties

The MainNet swap party is the one Cantex documents. The TestNet party is inferred from Cantex's pool
proofs and marked as such in `shared/networks.ts`. A wrong party id makes the transfer fail; it
cannot send funds to someone else.

## Veltra Wallet

> First build, LocalNet only, not audited. Details in [docs/WALLET.md](docs/WALLET.md).

- **Key custody.** The key is derived from a recovery phrase generated in the extension and stored
  only there, encrypted with AES-256-GCM under a key derived from your passphrase (PBKDF2-SHA-256,
  600,000 iterations). While unlocked it is held in memory-only session storage that pages cannot
  read. Veltra's servers never receive the key, the phrase or the passphrase.
- **What is signed.** The wallet decodes every prepared transaction, checks it against your swap
  (sender, receiver, token, amount, expiry, nothing extra) and recomputes its hash locally. If the
  node's hash differs, it refuses to sign.
- **Hosting.** Your party is hosted on Veltra's validator. The validator sees all of that party's
  transactions, as any hosting node does, and its downtime stops you from transacting (not your
  balance). You can leave with your recovery phrase.
- **The node gateway** relays onboarding, prepare and execute calls to the validator. It accepts a
  call for a party only with a fresh signature from that party's key, is rate-limited, logs no
  transaction contents and cannot sign.
- **Sites.** A site gets your party id and read access to your own party only after you approve the
  connection, and every signature opens an approval window the wallet opens itself, with its own
  decoding of the request. The origin shown comes from Chrome, not from the site.
- **Residual risk.** Veltra Wallet is only as safe as the extension build you install and the
  device it runs on. Install it only from the Chrome Web Store listing or a build of this repository,
  and keep large amounts in a hardware-backed wallet.

## Who sees what

| | Loop / browser wallet, plain transfer | Through Veltra's proxy | Veltra Wallet |
|---|---|---|---|
| Veltra | Nothing | The swap: your party, the token, the amount, the venue | Every transaction of your Veltra Wallet party |
| The venue | Your transfer and the swap it fills | The same | The same |
| The token's registry | Transfers of its token | The same | The same |
| Everyone else | Pool reserves, prices, aggregate volume | The same | The same |

Your swap history stays in your browser.

On DevNet, the app's OneSwap calls go through `/api/oneswap`, which adds Veltra's integrator key.
It sees your party, the pair, the amounts and the swap's state, never keys or funds. Anyone who can
reach it can use the key; acceptable on DevNet only.

## Supply chain

- The proxy package in `daml/dars/` is Splice's release DAR, unmodified.
- The wallet SDKs (Digital Asset's dApp SDK, Five North's Loop SDK) are pinned. `npm audit` is
  clean; a vulnerable transitive `uuid` is overridden to a fixed release.
- The site loads no scripts from other origins. See `vercel.json` for the full header set.

## The Veltra Pool

The experimental pool runs on LocalNet only.

**Traders.** An order locks the input in an allocation naming one exact leg (trader to operator,
`amountIn`), so it cannot be settled for more or for anything else. The output is created inside
the request the trader signed, which refuses anything below the trader's `minOut`. Orders expire,
can be cancelled before settlement, and an unfillable swap returns the input in the same
transaction. Nobody can place an order in someone else's name.

**Liquidity providers.** Funds stay in the provider's account in two committed allocations, for a
term of up to 90 days. Every swap re-checks every position (term, amounts, books equal to the sum of
positions), `x * y` never decreases and rounding favours the pool. Deposits must match the current
price within the pool's tolerance. A position can be withdrawn at any time, also while the pool is
paused, and **after the term the provider can take the funds back with their own signature,
without the operator**. Canton Coin goes further: the allocation expires and the funds unlock on
their own.

**The operator** executes every allocation. During a term a provider trusts it to settle only
through the pool contract; it could otherwise settle outside it, reorder or refuse orders (the
trader's minimum bounds the cost), or stop (orders expire, positions return at term end). Every
settlement is visible on the provider's own node and to the registry. A co-signing second executor
is on the roadmap.

**Privacy.** Every leg runs through the operator, so traders and providers never see each other.
The operator's public API returns pool terms, reserves and recent fills, nothing about parties.

**Limits.** At most 20 positions per pool, positions are not transferable, amounts have 10 decimal
places and the rounding remainder goes to the largest position.

**LocalNet only.** The scripts use LocalNet's well-known `unsafe` token secret, which the code
refuses on real networks. On LocalNet the operator serves the test token's registry API;
`scripts/fund-localnet.ps1` hands out test funds.
