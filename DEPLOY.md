# Deploying Veltra

Veltra has three deployable parts. Only the first is needed for swaps with Loop.

| Part | Needed for | Section |
|---|---|---|
| The site | Everything | [1](#1-the-site) |
| Veltra's validator and proxy | Featured-app rewards; Veltra Wallet | [2](#2-the-validator-and-the-proxy) |
| The node gateway | Veltra Wallet on public networks (planned) | [3](#3-the-node-gateway-veltra-wallet) |
| The extension | Veltra Wallet | [docs/WALLET.md](docs/WALLET.md#building-and-loading) |

## 1. The site

A static build plus small server functions in `api/`. `vercel.json` holds the build settings and the
security headers.

1. In Vercel, **Add New → Project** and import the repository. Keep the root directory at the
   repository root: `vercel.json` installs with `npm ci --prefix frontend`, builds with
   `npm --prefix frontend run build:mainnet` and serves `frontend/dist`.
2. **Settings → Build and Deployment → Node.js Version**: 22.x.
3. Deploy. `main` goes to production; other branches get preview addresses.
4. When the site has a domain, set `VITE_SITE_URL` to it so link previews use it.

### Headers

- **Content-Security-Policy**: scripts from the site only; network connections to the site, Cantex
  (`api.cantex.io`, `api.testnet.cantex.io`) and Loop (`cantonloop.com`, `testnet.cantonloop.com`);
  no framing. Inline styles are allowed because Loop's sign-in window injects a stylesheet. Any new
  wallet, data source or the node gateway's address has to be added here.
- **HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy** (no camera,
  microphone, location, payment or USB).
- No **Cross-Origin-Opener-Policy**: Loop signs in through a popup the app watches, which that header
  would break.
- `/assets/` files are content-hashed and cached for a year.

Cloudflare Pages works with the same build and output folder; the headers go into
`frontend/public/_headers` in Cloudflare's format.

### A DevNet site

Cantex has no DevNet, so a DevNet deployment swaps through OneSwap.

1. Create a DevNet integrator key at [devnet.oneswap.cc](https://devnet.oneswap.cc).
2. Add a second Vercel project from the same repository with `VITE_VELTRA_NETWORK=devnet` and
   `ONESWAP_API_KEY=<key>`. Without a key, `/api/oneswap` answers that OneSwap is not configured.
3. For testing, a Loop DevNet wallet with DevNet Canton Coin.

Locally, put `ONESWAP_API_KEY=...` in `frontend/.env.local` (git-ignored) and run
`npm run dev:devnet`.

`/api/oneswap` is open to anyone who reaches it and spends Veltra's key. That is acceptable on
DevNet and is why there is no MainNet equivalent.

## 2. The validator and the proxy

This makes Veltra's party a confirmer of each swap, which is what earns app rewards, and it is the
node that will host Veltra Wallet parties.

**You need** a validator on the target network (self-hosted or node-as-a-service) with a ledger
user that logs in through OAuth 2.0 client credentials and has participant-admin rights.

**Config.** Copy `config/pairs.example.json` to `config/pairs.<network>.json` and fill in:

| Key | Value |
|---|---|
| `ledger.url` | The validator's JSON Ledger API |
| `ledger.adminUser`, `ledger.appUser` | The ledger user the client logs in as (on Auth0: `<client id>@clients`) |
| `ledger.audience` | The audience the participant checks; Splice's default is `https://canton.network.global` |
| `ledger.oidc.tokenUrl`, `scope` | The identity provider's token endpoint and scope, if any |
| `userParticipants` | Other participants you run that host users; usually empty |
| `scan` | DevNet only: a Scan reachable from your machine, used to feature the party |

**Run the setup** with the credentials in the environment, never in a file:

```powershell
$env:VELTRA_NETWORK = 'devnet'
$env:VELTRA_OIDC_CLIENT_ID = '<client id>'
$env:VELTRA_OIDC_CLIENT_SECRET = '<client secret>'
node scripts/proxy-setup.ts
```

It uploads the proxy package (or tells you to ask the node's operator if uploads are closed),
allocates the `veltra-app` party, features it where the network allows self-featuring (DevNet),
creates the proxy and writes `frontend/public/veltra-proxy.<network>.json`. It is idempotent.

**Switch the app over** by setting `proxy: '/veltra-proxy.<network>.json'` for that network in
`shared/networks.ts`.

**Users' side.** Loop users' swaps go through the proxy once Five North has loaded
`splice-util-featured-app-proxies` 1.2.5 on Loop's validators; until then the app sends plain
transfers. Veltra Wallet users get the proxy straight away, since their parties are hosted here.

Create `veltra-app` once, on the validator you intend to keep: it is the party named in the
featured app application and the Canton Coin lock.

## 3. The node gateway (Veltra Wallet)

> Planned; see [docs/WALLET.md](docs/WALLET.md#what-it-changes-for-veltra).

The gateway will be a server function in `api/` that relays the Veltra Wallet extension's onboarding,
prepare, execute and read calls to the validator from section 2, after checking a signature from the
wallet's key. Deployment will need:

- the validator's client credentials as environment variables on the site's project (a ledger user
  limited to the rights the gateway needs, separate from the setup user);
- the gateway's address in the extension's `host_permissions` and network list;
- rate limits configured for the hosting platform;
- monitoring of the validator's traffic balance, since it pays for hosted parties' submissions.

## 4. Before applying as a featured app

| Step | Owner |
|---|---|
| Company details, website and background for the application | Veltra |
| A validator, the `veltra-app` party and the proxy (section 2) | Veltra, with the validator provider |
| The proxy package on Loop's validators | Five North |
| A first small MainNet swap (at least 50 CC) | Veltra |
| The site live on MainNet for a while (the form asks for how long) | Veltra |
| 5,000,000 CC locked for `veltra-app` (CIP-0116) from a separate locking party | Veltra, with a lock provider |
| A security audit, before the asset-moving tier, covering Veltra Wallet | Veltra, with an auditor |

Details in [docs/FEATURED-APP.md](docs/FEATURED-APP.md); audit scope in
[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).
