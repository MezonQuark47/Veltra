# Threat model

What Veltra protects, whom it trusts and where an audit should look. It covers three components:

- **the swap app**: a front end that prices a swap and sends the user's transfer to a venue,
  optionally through Veltra's proxy;
- **Veltra Wallet** (in development): an in-browser key and the node gateway that relays its
  transactions to Veltra's validator ([WALLET.md](WALLET.md));
- **the Veltra Pool** (`daml/veltra`, LocalNet): self-custodial liquidity on Token Standard V2.

## Assets

| Asset | Where it lives |
|---|---|
| Users' tokens | On the user's own party. Veltra never holds them. |
| Veltra Wallet keys | In the user's browser, encrypted with their passphrase; the recovery phrase on paper |
| Veltra Wallet parties' hosting | Veltra's validator (confirmation rights, no keys) |
| Pool providers' tokens | Committed allocations in the provider's own account, with the operator as executor |
| Veltra's featured party and its rewards | Veltra's validator |
| Validator client credentials | Environment variables on the machines and functions that use them; never in files |
| The OneSwap integrator key | An environment variable read only by `api/oneswap.ts` |

## Trust assumptions

1. **Users trust their wallet** to show the transfer they sign. For Veltra Wallet this is Veltra's
   own code: it decodes the prepared transaction and recomputes its hash before signing, so it does
   not trust the node.
2. **Users trust the venue** to fill the transfer. Veltra checks the quote against the pools'
   reserves (`shared/quote.ts`) and quotes again before signing; it cannot force a fill.
3. **Users trust the site's code.** For Loop and browser wallets a compromised site can at worst ask
   for a bad signature, which the wallet shows. For Veltra Wallet a compromised site can read the key
   while it is unlocked. This is the largest risk the wallet adds.
4. **Veltra Wallet users trust Veltra's validator for availability**, not for funds.
5. **The proxy cannot change a transfer.** `WalletUserProxy_BatchTransfer` runs exactly the factory
   call the user signed; `shared/proxy.ts` wraps nothing but one V1 `TransferFactory_Transfer`.
6. **Pool providers trust the operator** for liveness and fair ordering. The contracts bound it: a
   swap settles only legs the trader's allocation names, at or above the trader's `minOut`;
   `x * y` never decreases; the books equal the sum of positions; and after the term the funds
   return without the operator. Within those bounds it could order swaps in its favour or refuse
   service.

## Threats

### Swap app

| Threat | Mitigation | Status |
|---|---|---|
| Altered front end (hosting or dependency compromise) | CSP `script-src 'self'`, no CDNs, lockfile; the wallet shows the real transfer | In place; add dependency audit to CI |
| Venue fills far worse than quoted | Quote rebuilt from reserves; fresh quote at Swap; impact above 5% needs consent, above 30% refused; user's limit | In place, tested |
| Stale quote | Re-quote at Swap; 15-minute transfer expiry | In place |
| Integrator key leak | Server-side only; allow-listed calls | In place; add rate limiting |
| Ledger credentials leak | Environment only; LocalNet's well-known secret refused elsewhere | In place |
| Reward abuse | No volume incentives, no markers, activity monitoring | Policy, see [FEATURED-APP.md](FEATURED-APP.md) |
| Featured party key loss | Recovery plan; two or more validators | Not started |

### Veltra Wallet

| Threat | Mitigation | Status |
|---|---|---|
| Script injection reads the unlocked key | Strict CSP, Trusted Types, no third-party scripts, short unlock window, key dropped on lock | Design |
| Malicious build exfiltrates keys | Locked dependencies, CI audit, reproducible builds with published hashes, signed releases; users told to keep large balances elsewhere | Design |
| Offline brute force of a stolen encrypted blob | PBKDF2-SHA-256 with 600,000 iterations, passphrase strength minimum, the phrase never stored | Design |
| Node or gateway prepares a different transaction | Local decoding against the user's intent; local hash recomputation; mismatch refuses | Design; needs tests against real prepared transactions |
| Someone submits in a user's name through the gateway | Gateway requires a fresh signature from the party's key over a server challenge; it cannot sign | Design |
| Gateway abuse (spam, traffic draining) | Per-party and per-address rate limits; traffic balance monitoring | Design |
| Validator outage | Funds unaffected; second validator and party re-hosting on the roadmap | Open |
| Phishing clone of the site | Keys are bound to Veltra's origin; the signing screen shows the decoded transaction | Design |
| User loses passphrase and phrase | Unrecoverable by design; phrase confirmation at onboarding, backup reminders | Design |

### Veltra Pool

| Threat | Mitigation | Status |
|---|---|---|
| One expired position stops all swaps | Swaps close expired positions on the way | Fixed, tested |
| Operator settles a provider's allocation wrongly | Fixed terms on allocations (`checkFunding`); provider legs computed pro rata in the contract; books checked after each swap | In place, tested |
| A registry returns a pending allocation | Refused in `Token.daml`; the swap fails as a whole | In place |
| Contention | One `PoolState` per pool, at most 20 positions | Known limit |
| Who traded with whom | The operator sits in the middle of every leg | In place |

## Audit scope

1. **Veltra Wallet**: key derivation and storage, unlock and lock, transaction decoding and hash
   recomputation, onboarding, and the node gateway (auth, rate limits, logging).
2. **Swap flow**: `shared/quote.ts`, `shared/proxy.ts`, `shared/settle.ts`,
   `frontend/src/swap/execute.ts`, `frontend/src/ledger/wallet.ts`.
3. **Hosting**: `api/`, the CSP and headers in `vercel.json`, the build pipeline.
4. **Veltra Pool**: `daml/veltra` (Pool, Orders, Token, Math, State) with `daml/veltra-test`, and
   `operator/`, if the pool goes beyond LocalNet.
