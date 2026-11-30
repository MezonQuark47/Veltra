# Veltra

**Fast token swaps on the Canton Network, from your own wallet.**

Veltra finds the price at the deepest pool on the network, rebuilds that price from the pool's
public reserves, prices it again the moment you press Swap, and hands your wallet one transfer to
sign. There is no account and no Veltra fee, and Veltra never holds your tokens.

> Not audited. Read [SECURITY.md](SECURITY.md) before using it with real funds.

## Where it runs

| Network | Liquidity | Wallets | State |
|---|---|---|---|
| Canton MainNet | [Cantex](https://cantex.io) pools, through the public Connect API | Loop | Pricing and guards verified with live data; first MainNet swap pending |
| Canton TestNet | Cantex | Loop | Pricing and guards verified with live data |
| Canton DevNet | [OneSwap](https://docs.oneswap.cc) (Cantex has no DevNet) | Loop | Everything up to the signature verified; first live swap next |
| LocalNet | The experimental Veltra Pool (below) | Wallet Gateway | End to end |
| LocalNet (first build) | | **Veltra Wallet** (Chrome extension) | Built and unit-tested; public networks wait for the node gateway, see [docs/WALLET.md](docs/WALLET.md) |

## Veltra Wallet

Veltra's own Canton wallet, as a Chrome extension (`extension/`). It speaks CIP-0103, so it works
with Veltra and with any other Canton dApp built on the dApp SDK:

- the signing key comes from a 24-word recovery phrase created in your browser and never leaves it;
- it is stored encrypted with your passphrase and locks itself after a few minutes;
- the wallet is your own Canton party, hosted on Veltra's validator but authorised only by your key:
  no node gets the right to submit for it;
- before signing, it decodes the transaction, recomputes its hash itself and shows you what it does;
- sites must ask to connect, can only read your own party, and every signature opens an approval
  window.

Loop and CIP-0103 browser wallets keep working exactly as before. What the wallet changes for
Veltra's servers, privacy and costs is set out in [docs/WALLET.md](docs/WALLET.md#what-changes-in-veltra).

## What a swap goes through

```
1  quote      Veltra asks the venue for a route and the expected output
2  guard 1    the output is recomputed from the pools' reserves     mismatch: Swap stays locked
3  you        set the amount and a price limit
4  guard 2    a fresh quote when you press Swap                    worse than your limit: nothing is sent
5  wallet     one token-standard transfer to the venue, valid 15 minutes
              (through Veltra's proxy where it is set up)
6  venue      fills it from its pools and sends the output to your wallet
7  Veltra     watches your balance until the output lands
```

Around those steps Veltra also:

- asks you to accept a price impact above 5% and refuses one above 30%;
- flags a pool whose price is far from Canton Coin's market price;
- checks your balance, the venue's minimum size and whether your wallet can receive the token you
  buy (a transfer pre-approval);
- keeps your swap history in your browser only, and follows a swap the wallet never confirmed until
  its transfer would have expired, instead of calling it failed.

### Fees

Only the venue's. On Cantex: the pool fee, Cantex's 0.20% Connect fee and a small Canton Coin network
fee (minimum swap 50 CC). On OneSwap: the pool fee and a network fee, both from the input. Veltra
adds nothing.

### The DevNet venue

OneSwap opens each swap with an integrator key that must stay off the browser, so the DevNet site
calls `/api/oneswap` (`api/oneswap.ts`), a small function that adds the key and allows only the
calls the app makes. OneSwap answers with a deposit party per swap, holds the swap to your minimum
output and refunds what it cannot fill.

## How Veltra is paid

Veltra charges users nothing. It is paid by the network: under Canton's traffic-based app rewards
(CIP-0104), the traffic a transaction burns is shared among the featured apps that confirm it.

Veltra confirms a swap by running its transfer through Splice's `WalletUserProxy` (package
`splice-util-featured-app-proxies`, by Digital Asset). Your wallet signs one exercise on a proxy
contract that Veltra's party co-signs; inside it runs exactly the transfer your wallet prepared and
nothing else (`shared/proxy.ts` refuses anything other than one V1 transfer). Veltra creates no
activity markers. If your wallet's node does not have the proxy package, the app falls back to a
plain transfer before you sign.

For Veltra Wallet users the proxy is available from day one, since their party is hosted on
Veltra's own validator. Setting up the validator and the proxy: [DEPLOY.md](DEPLOY.md). The road to
featured status: [docs/FEATURED-APP.md](docs/FEATURED-APP.md).

## Architecture

```
browser ── frontend/ (React, Vite, three.js)
   │          ├─ pricing, guards, fill tracking      shared/quote.ts, shared/settle.ts
   │          ├─ wallets                             frontend/src/ledger/
   │          └─ finds wallets over CIP-0103         Veltra Wallet appears like any extension
   │
   ├──► venue APIs        Cantex Connect (TestNet, MainNet) · OneSwap via /api/oneswap (DevNet)
   ├──► user's wallet     Loop · CIP-0103 · Wallet Gateway

extension/ (Veltra Wallet) ── keys, vault, checks, signing ──► node gateway (planned) ──► Veltra's validator
```

## Running it

```powershell
cd frontend
npm install
npm run dev            # TestNet, http://localhost:5173
npm run dev:mainnet    # MainNet
npm run dev:devnet     # DevNet through OneSwap; put ONESWAP_API_KEY in frontend/.env.local
```

To swap on TestNet you need a [Loop](https://docs.fivenorth.io/loop-sdk/overview/) TestNet wallet
with test Canton Coin and a transfer pre-approval for the token you buy.

## Tests

```powershell
node --test shared/*.test.ts          # pricing, guards, OneSwap, proxy wrapper, settling, ledger login
node scripts/smoke-cantex.ts          # every TestNet pair against live Cantex data
node scripts/smoke-cantex.ts mainnet  # every MainNet pair
./scripts/test.ps1                    # unit tests plus the Daml suite of the Veltra Pool
```

On a Turkish (or other dotted-i) system locale the Daml tools need an English JVM locale;
`scripts/test.ps1` sets it. `dpm` also fails on paths that contain spaces.

## Repository

| Path | Contents |
|---|---|
| `frontend/` | The site: pages, swap flow, wallets, the 3D scene |
| `shared/` | Code shared by the site and scripts: venue clients, pricing and guards, proxy wrapper, network settings |
| `api/` | Server functions next to the site: the OneSwap forwarder, later the Veltra Wallet node gateway |
| `extension/` | Veltra Wallet, the Chrome extension: keys, vault, CIP-0103 provider, checks, approval windows |
| `daml/` | The Veltra Pool contracts and their tests |
| `operator/`, `config/` | The Veltra Pool operator and per-network config |
| `scripts/` | LocalNet, proxy setup, end-to-end and smoke tests |
| `docs/` | [Veltra Wallet](docs/WALLET.md), [featured app plan](docs/FEATURED-APP.md), [threat model](docs/THREAT-MODEL.md) |

## The Veltra Pool (experimental)

A self-custodial liquidity pool on Token Standard V2: providers' funds never leave their own
accounts; they sit in committed allocations for a term, every swap settles pro rata against all
providers through the operator, and the funds come back by themselves when the term ends. It runs
end to end on LocalNet and is not the liquidity source on public networks.

```powershell
./scripts/localnet.ps1 up; ./scripts/wallet-gateway.ps1 up
cd daml; dpm build --all; cd ..
node operator/index.ts
cd frontend; npm run dev:localnet
```

Its guarantees and trust model are in [SECURITY.md](SECURITY.md#the-veltra-pool).

## Roadmap

1. First live swaps through Loop on DevNet, then MainNet
2. **Veltra Wallet**: end-to-end on LocalNet, then the node gateway and DevNet, then an external
   review ([next steps](docs/WALLET.md#next))
3. Veltra's validator and proxy on DevNet, then MainNet; then the featured app application
4. CIP-0103 wallets for swaps (needs a registry endpoint per token)
5. A minimum-output guarantee on Cantex as soon as Connect supports one

## Credits

Liquidity from [Cantex](https://docs.cantex.io) and, on DevNet, [OneSwap](https://docs.oneswap.cc).
Veltra is independent and not affiliated with either. The token-standard packages, the V2 test token
and `splice-util-featured-app-proxies` in `daml/dars/` are from
[Splice](https://github.com/hyperledger-labs/splice) (Apache-2.0).

## License

Apache-2.0. See [LICENSE](LICENSE).
