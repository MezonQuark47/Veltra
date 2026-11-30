import { useState } from 'react'
import { networkById } from '../../shared/networks.ts'
import type { Account, WalletState } from '../../shared/protocol.ts'
import { call } from '../bridge.ts'
import { Bar, Copy, Shell, Spinner, shortParty } from '../parts.tsx'

export function JoinCard({ state, onJoined }: { state: WalletState; onJoined: (a: Account) => void }) {
  const net = networkById(state.networkId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!net) return null
  const join = async () => {
    setBusy(true)
    setError('')
    try {
      onJoined(await call<Account>({ op: 'join', networkId: net.id }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="card hero">
      <span className="label">Not on {net.label} yet</span>
      <h2>
        Join <em>{net.label}</em>
      </h2>
      <p className="small">
        Your key becomes your own Canton party on {net.label}. A node hosts it, but only your key can authorise what it does. The wallet checks the node’s proposal before signing it.
      </p>
      {!net.enabled && <span className="chip warn">{net.note}</span>}
      {error && <span className="error">{error}</span>}
      <button className="btn full" disabled={!net.enabled || busy} onClick={join}>
        {busy ? <Spinner /> : `Join ${net.label}`}
      </button>
    </div>
  )
}

export default function Home({ state, setState, onSettings }: { state: WalletState; setState: (s: WalletState) => void; onSettings: () => void }) {
  const net = networkById(state.networkId)
  const sites = Object.values(state.permissions)
  const acc = state.account

  const setNetwork = async (networkId: string) => setState(await call<WalletState>({ op: 'setNetwork', networkId }))
  const refresh = async () => setState(await call<WalletState>({ op: 'state' }))

  return (
    <Shell
      bar={<Bar networkId={state.networkId} onNetwork={setNetwork} />}
      foot={
        <div className="row">
          <button className="btn ghost" onClick={onSettings}>
            Settings
          </button>
          <button className="btn ghost" onClick={async () => setState(await call<WalletState>({ op: 'lock' }))}>
            Lock
          </button>
        </div>
      }
    >
      {acc ? (
        <div className="card hero">
          <div className="row" style={{ alignItems: 'center' }}>
            <span className="label">Your party on {net?.label}</span>
            <span style={{ marginLeft: 'auto' }}>
              <Copy text={acc.partyId} />
            </span>
          </div>
          <div className="party" title={acc.partyId}>
            {shortParty(acc.partyId)}
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span className="chip">● self-custody</span>
            <span className="chip ice">
              hosted by {acc.hosting.length} node{acc.hosting.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>
      ) : (
        <JoinCard state={state} onJoined={() => void refresh()} />
      )}

      <div>
        <p className="eyebrow" style={{ marginBottom: 10 }}>
          Connected sites
        </p>
        {sites.length ? (
          <div className="list">
            {sites.map((s) => (
              <div key={s.origin}>
                <span className="kv">
                  <span className="v">{s.origin.replace(/^https:\/\//, '')}</span>
                  <span className="mono muted">since {new Date(s.connectedAt).toLocaleDateString()}</span>
                </span>
                <button className="link" onClick={async () => setState(await call<WalletState>({ op: 'revoke', origin: s.origin }))}>
                  disconnect
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="small muted">No site is connected on {net?.label}. Sites ask first, and you can disconnect them here at any time.</p>
        )}
      </div>
    </Shell>
  )
}
