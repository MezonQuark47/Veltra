// The approval window. Everything shown comes from the service worker's own
// decoding of the request, never from the site's description of it.

import { useEffect, useState } from 'react'
import { networkById } from '../../shared/networks.ts'
import type { ApprovalView, WalletState } from '../../shared/protocol.ts'
import type { TxNodeView, TxSummary } from '../../shared/verify.ts'
import { call, keepAlive } from '../bridge.ts'
import { Bar, Passphrase, Shell, Spinner, shortParty } from '../parts.tsx'
import { JoinCard } from './Home.tsx'
import { useUnlock } from './Unlock.tsx'

function Origin({ origin, verb }: { origin: string; verb: string }) {
  const url = new URL(origin)
  const local = url.protocol === 'http:'
  return (
    <div className="origin">
      <span className="label">{verb}</span>
      <b>{url.host}</b>
      <span className="row" style={{ gap: 6 }}>
        {local ? <span className="chip warn">local site · http</span> : <span className="chip ice">https</span>}
      </span>
    </div>
  )
}

const shortTemplate = (t: string) => t.split(':').slice(-2).join(':')

function NodeView({ n, me, depth = 0 }: { n: TxNodeView; me?: string; depth?: number }) {
  if (depth > 2) return null
  return (
    <div className="node" style={{ marginLeft: depth * 10 }}>
      <span className="t">
        {n.kind} · {shortTemplate(n.template)}
      </span>
      {n.choice && <span className="c">{n.choice}</span>}
      {n.actingParties.length > 0 && <span className="mono muted">by {n.actingParties.map((p) => (p === me ? 'you' : shortParty(p))).join(', ')}</span>}
      {n.children.slice(0, 6).map((c, i) => (
        <NodeView key={i} n={c} me={me} depth={depth + 1} />
      ))}
    </div>
  )
}

export function Transaction({ s, me }: { s: TxSummary; me?: string }) {
  const [raw, setRaw] = useState(false)
  const others = s.parties.filter((p) => p !== me)
  return (
    <>
      <div className="card">
        <div className="check">
          <i>✓</i> Hash recomputed in your wallet and matches the node’s
        </div>
        <div className="check">
          <i>✓</i> Acts only as you
        </div>
      </div>
      {s.highlights.length > 0 && (
        <div className="list">
          {s.highlights.map((h, i) => (
            <div key={i}>
              <span className="label">{h.label}</span>
              <span className="mono" style={{ textAlign: 'right', wordBreak: 'break-all', color: h.value === me ? 'var(--volt)' : undefined }}>
                {h.value === me ? 'you' : h.value.includes('::') ? shortParty(h.value) : h.value}
              </span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'grid', gap: 6 }}>
        <span className="label">
          What runs ({s.nodeCount} step{s.nodeCount === 1 ? '' : 's'})
        </span>
        {s.roots.map((n, i) => (
          <NodeView key={i} n={n} me={me} />
        ))}
      </div>
      {others.length > 0 && (
        <div className="kv">
          <span className="label">Other parties involved</span>
          {others.slice(0, 6).map((p) => (
            <span key={p} className="v">
              {shortParty(p)}
            </span>
          ))}
          {others.length > 6 && <span className="mono muted">and {others.length - 6} more</span>}
        </div>
      )}
      {s.maxRecordTime && <span className="mono muted">Valid until {new Date(s.maxRecordTime).toLocaleString()}</span>}
      <button className="link" onClick={() => setRaw((v) => !v)}>
        {raw ? 'hide' : 'show'} full transaction
      </button>
      {raw && <pre className="raw">{JSON.stringify(s.roots, null, 2)}</pre>}
    </>
  )
}

export default function Approve({ id, state, refresh }: { id: string; state: WalletState | null; refresh: () => Promise<void> }) {
  const [view, setView] = useState<ApprovalView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const unlock = useUnlock(() => void refresh())
  // the buttons wake up a moment after the window shows, so a click meant
  // for something else can never land on Sign
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      clearTimeout(t)
      setArmed(false)
      if (document.visibilityState === 'visible') t = setTimeout(() => setArmed(true), 900)
    }
    arm()
    document.addEventListener('visibilitychange', arm)
    window.addEventListener('focus', arm)
    return () => {
      clearTimeout(t)
      document.removeEventListener('visibilitychange', arm)
      window.removeEventListener('focus', arm)
    }
  }, [])

  useEffect(() => keepAlive(), [])
  useEffect(() => {
    call<ApprovalView>({ op: 'approval:get', id }).then(setView, (e: Error) => setError(e.message))
  }, [id])

  const decide = async (approve: boolean) => {
    setBusy(true)
    try {
      await call({ op: 'approval:decide', id, approve })
      window.close()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const net = view ? networkById(view.networkId) : undefined
  const locked = state && !state.unlocked
  const needsAccount = view?.kind === 'connect' && state && !state.account

  if (error && !view)
    return (
      <Shell foot={<button className="btn ghost full" onClick={() => window.close()}>Close</button>}>
        <div className="center">
          <h2>Request ended</h2>
          <p className="small">{error}</p>
        </div>
      </Shell>
    )
  if (state && !state.hasVault)
    return (
      <Shell foot={<button className="btn full" onClick={() => (location.hash = '/welcome')}>Set up Veltra Wallet</button>}>
        <div className="center">
          <h2>
            No wallet <em>yet</em>
          </h2>
          <p className="small">A site asked to use Veltra Wallet. Create or restore a wallet first, then connect again from the site.</p>
        </div>
      </Shell>
    )
  if (!view || !state)
    return (
      <Shell>
        <div className="center">
          <Spinner />
        </div>
      </Shell>
    )

  const title = view.kind === 'connect' ? 'wants to connect' : view.kind === 'transaction' ? 'asks you to sign a transaction' : 'asks you to sign a message'

  return (
    <Shell
      bar={<Bar networkId={view.networkId} />}
      foot={
        locked ? (
          <button className="btn full" disabled={!unlock.pass || unlock.busy} onClick={unlock.submit}>
            {unlock.busy ? <Spinner /> : 'Unlock to continue'}
          </button>
        ) : (
          <div className="row">
            <button className="btn ghost" disabled={busy || !armed} onClick={() => decide(false)}>
              Reject
            </button>
            <button className="btn" disabled={busy || !armed || !!needsAccount} onClick={() => decide(true)}>
              {busy ? <Spinner /> : view.kind === 'connect' ? 'Connect' : 'Sign'}
            </button>
          </div>
        )
      }
    >
      <Origin origin={view.origin} verb={title} />

      {locked && (
        <>
          <Passphrase value={unlock.pass} onChange={unlock.setPass} label="Passphrase to unlock" autoFocus />
          {unlock.error && <span className="error">{unlock.error}</span>}
        </>
      )}

      {view.kind === 'connect' && (
        <>
          {needsAccount && !locked && <JoinCard state={state} onJoined={() => void refresh()} />}
          <div className="card">
            <span className="label">This site will be able to</span>
            <div className="check">
              <i>✓</i> See your party id on {net?.label}
            </div>
            <div className="check">
              <i>✓</i> Read your own contracts and balances
            </div>
            <div className="check">
              <i>✓</i> Ask you to sign, each time in a window like this
            </div>
            <span className="label" style={{ marginTop: 6 }}>
              It will never
            </span>
            <div className="check">
              <i className="no">✕</i> See your key or move anything without you
            </div>
          </div>
        </>
      )}

      {view.kind === 'transaction' && <Transaction s={view.data as TxSummary} me={view.partyId} />}

      {view.kind === 'message' && (
        <>
          <div className="message">{(view.data as { message: string }).message}</div>
          <p className="small muted">Signing a message moves no funds. The signature is bound to this site’s address and cannot be used as a transaction.</p>
        </>
      )}

      {error && <span className="error">{error}</span>}
    </Shell>
  )
}
