# Veltra Wallet (extension)

A non-custodial Canton Network wallet for Chrome. Design, security model and status:
[docs/WALLET.md](../docs/WALLET.md).

```
src/background/   service worker: vault, keys, site permissions, approvals, ledger calls, signing
src/content/      relays the Canton dApp SDK's window messages to the worker (decides nothing)
src/inpage/       announces the wallet to dApps (canton:announceProvider)
src/shared/       keys, vault, verification, site policy, ledger client, networks, protocol
src/ui/           popup and approval windows (React)
test/             node --test: SLIP-0010 vectors, vault, site policy, onboarding and transaction checks
```

```powershell
npm install
npm test
npm run e2e        # needs LocalNet up: joins, signs a tap of test CC, checks the balance
npm run e2e:browser -- --site http://localhost:5173   # the built extension in a real browser, incl. the Veltra site
npm run build      # extension in dist/: chrome://extensions → Developer mode → Load unpacked
npm run dev:ui     # screens against a mock: http://localhost:5288/preview.html
```
