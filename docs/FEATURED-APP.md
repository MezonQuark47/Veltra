# Featured app plan

How Veltra intends to qualify as a Canton featured app, and what is still open.

Based on the Canton Foundation's *Featured App Qualification and Guidance* (v2.0b, approved
2026-10-22) and the CIP-0116 locking FAQ, both at intro.canton.foundation. Thresholds change with
public notice; check both documents again before applying.

Featured status exists on MainNet only. DevNet, where a party may feature itself, is where the proxy
and the reward flow are tested first.

## Veltra in the application

- **What it is.** A swap front end and its own wallet extension. Users swap from their own wallet;
  the swap fills at a venue (Cantex on MainNet). Veltra charges no fee.
- **How it is paid.** Each swap's transfer runs inside Splice's `WalletUserProxy`, so Veltra's
  featured party confirms it and shares the app reward for its traffic (CIP-0104, about 1.0 reward
  weight per $1 of traffic burned).
- **Veltra Wallet.** Parties of the wallet extension are hosted on Veltra's validator. Their swaps
  run through the proxy from the start, and the validator pays their traffic. See
  [WALLET.md](WALLET.md).
- **The Veltra Pool** is experimental, runs on LocalNet only, and is not the MainNet liquidity
  source.

## Parties

The guidance asks for a rewarded party used for nothing else, a separate operations party, and a
separate party for the Canton Coin lock.

| Role | Party hint | Configured in | Used for |
|---|---|---|---|
| Featured app party | `veltra-app` | `FEATURED_APP_HINT` in `operator/network.ts` | Co-signs the proxy. Named in the application and the on-chain vote. Nothing else. |
| Operations | `veltra-operator` | `operatorHint` in `config/pairs.<network>.json` | The Veltra Pool (LocalNet) |
| Wallet hosting | none (one party per user) | Veltra Wallet onboarding | Users' own external parties; Veltra holds no keys for them |
| Locking party | set by the lock provider | `lockingHint` (optional) | Holds the 5,000,000 CC lock; disclosed to the Foundation |

`scripts/proxy-setup.ts` and the operator refuse a config that gives two roles the same party. A
change of the featured party after approval goes through the Foundation's party-id change process,
so it is created once, on the validator that will be kept.

## Basic featured app

| Requirement | Status | Next |
|---|---|---|
| 5,000,000 CC locked per featured party (CIP-0116) | Planned through a lock provider | Choose the provider and the term (unlocking runs over 60 days); get the locking party id |
| Locking party apart from normal activity | Planned | The provider's locking party is used for this lock only |
| Application form | Not started | Submit once the rows below are done, stating that the lock is ready |
| Separate featured and operations parties | Done in code | Allocate both on the MainNet validator |
| A validator with the proxy package and ledger API access | Not started | Choose a validator or node-as-a-service; run `scripts/proxy-setup.ts` |
| The proxy package on users' validators | Waiting on Five North for Loop; automatic for Veltra Wallet | Ask Five North to load `splice-util-featured-app-proxies` 1.2.5 |
| Live on MainNet with a first real swap | Not started | [DEPLOY.md](../DEPLOY.md#4-before-applying-as-a-featured-app) |

### Does the lock pay for itself?

Rewards come only from traffic that real swaps burn, and the lock costs money whether or not anyone
swaps. Before committing:

```
monthly cost of the lock  <=  swaps per month  x  traffic burned per swap ($)  x  reward per $1 burned
```

Take the reward per $1 burned from current round data (the cap is $1.50 today and may drop to
$0.79), measure the traffic per swap on DevNet, and only commit if the numbers work at a cautious
volume. Veltra Wallet adds a cost on the other side of this equation: the validator pays its hosted
parties' traffic.

## Asset-moving featured app

A swap app moves assets, so this tier follows Basic status.

| Requirement | Veltra |
|---|---|
| Basic status in good standing | First |
| About three integrations with featured wallets, venues or assets | Loop (wallet), Cantex (venue), Canton Coin and USDCx (assets); CBTC on DevNet |
| CIP-0056 / CIP-0112 for assets, CIP-0103 for wallets | CIP-0056 V1 transfers; CIP-0103 wallets supported; the pool uses CIP-0112 |
| Pre-approvals and UTXO auto-merge | Missing pre-approvals are detected before a swap; Veltra Wallet will set one up at onboarding and merge its own UTXOs within the operational limits |
| Net-positive fees per user | No Veltra fee; verify that the proxy adds no traffic cost for users |
| Segregated operator parties | See Parties |
| Co-validation by two or more independent validators, and recovery from node loss | Not started; matters more once Veltra Wallet parties are hosted |
| Full security audit shared with the Tokenomics Committee | Not started; scope in [THREAT-MODEL.md](THREAT-MODEL.md) |
| Open access, no gated sign-up | Yes; Veltra Wallet needs no account either |

## After approval

- Rewards come from real user activity only. Wash trading, bots, paid or collusive volume, needless
  UTXO merges, or splitting and batching transactions to farm rewards lead to a pause. Veltra Wallet
  must never submit transactions the user did not ask for.
- Under the pre-CIP-0104 marker rules: markers within two rounds of the burn, a 1:1 target, a pause
  above 15% overage over 24 hours or 3% over 30 days. Veltra creates no markers
  (`optFeaturedAppRightCid: null` in `shared/proxy.ts`); revisit if Veltra Wallet's role as a wallet
  provider changes what it may mark.
- Activity jumps above 100% day over day, or more than 5% daily pool impact, trigger a review.
- Operational limits: merges aim for 10 UTXOs (4 or fewer per party on average), drip campaigns stay
  under 0.125 TPS, billing at most once per customer every 12 hours.
