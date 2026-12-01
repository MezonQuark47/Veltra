// The networks the wallet knows. A party lives on one network; the wallet
// keeps one party per network, all from the same key.
//
// kind:
//   localnet  a developer's own Splice LocalNet. The participant accepts the
//             well-known 'unsafe' HMAC secret, so the wallet mints its own
//             ledger token. Only ever for local testing.
//   gateway   a public network, reached through Veltra's node gateway, which
//             authenticates the wallet by a signature from its key. The
//             gateway is not deployed yet, so these networks are listed but
//             switched off.

export interface Network {
  id: string // CIP-0103 network id
  label: string
  kind: 'localnet' | 'gateway'
  ledgerUrl: string
  enabled: boolean
  note?: string
  /** Scan: Canton Coin's token registry */
  scanUrl?: string
  /** a relay for other tokens' registries: <relay>/<admin>/transfer-factory, .../transfers/<id>/<action> */
  registryRelay?: string
  /** localnet only */
  ledgerUser?: string
  hmacSecret?: string
  audience?: string
}

export const NETWORKS: readonly Network[] = [
  {
    id: 'canton:localnet',
    label: 'LocalNet',
    kind: 'localnet',
    ledgerUrl: 'http://localhost:2975',
    enabled: true,
    note: 'Your own Splice LocalNet, for testing',
    scanUrl: 'http://scan.localhost:4000',
    // the Veltra operator serves the test tokens' registry on LocalNet
    registryRelay: 'http://localhost:7600/api/registry',
    ledgerUser: 'ledger-api-user',
    hmacSecret: 'unsafe',
    audience: 'https://canton.network.global',
  },
  { id: 'canton:devnet', label: 'DevNet', kind: 'gateway', ledgerUrl: '', enabled: false, note: 'Needs the Veltra node gateway (coming)' },
  { id: 'canton:testnet', label: 'TestNet', kind: 'gateway', ledgerUrl: '', enabled: false, note: 'Needs the Veltra node gateway (coming)' },
  { id: 'canton:mainnet', label: 'MainNet', kind: 'gateway', ledgerUrl: '', enabled: false, note: 'Needs the Veltra node gateway (coming)' },
]

export const DEFAULT_NETWORK = 'canton:localnet'

export function networkById(id: string): Network | undefined {
  return NETWORKS.find((n) => n.id === id)
}
