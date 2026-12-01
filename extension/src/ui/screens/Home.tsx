import { useCallback, useEffect, useState } from 'react'
import { networkById } from '../../shared/networks.ts'
import type { Account, WalletState } from '../../shared/protocol.ts'
import type { PendingTransfer, Portfolio } from '../../shared/tokens.ts'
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

function usePortfolio(state: WalletState) {
  const [p, setP] = useState<Portfolio | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const party = state.account?.partyId
  const load = useCallback(async () => {
    if (!party) return
    setBusy(true)
    try {
      setP(await call<Portfolio>({ op: 'portfolio' }))
      setError('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [party, state.networkId])
  useEffect(() => {
    setP(null)
    void load()
  }, [load])
  return { p: p && p.party === party && p.networkId === state.networkId ? p : null, error, busy, load }
}

const until = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '')

function Pending({ list, incoming, onAnswer }: { list: PendingTransfer[]; incoming: boolean; onAnswer: (kind: 'accept' | 'reject' | 'withdraw', id: string) => void }) {
  if (!list.length) return null
  return (
    <div>
      <p className="eyebrow" style={{ marginBottom: 10 }}>
        {incoming ? 'Waiting for you' : 'Sent, not yet taken'}
      </p>
      <div className="list">
        {list.map((t) => {
          const who = incoming ? t.sender : t.receiver
          return (
            <div key={t.cid} className="pending">
              <span className="kv">
                <span className="v">
                  {incoming ? '+' : '−'}
                  {t.amount} {t.label}
                </span>
                <span className="mono muted" title={who ?? ''}>
                  {incoming ? 'from' : 'to'} {who ? shortParty(who) : '—'}
                  {t.executeBefore ? ` · until ${until(t.executeBefore)}` : ''}
                </span>
                {t.memo && <span className="mono muted">“{t.memo}”</span>}
              </span>
              {incoming ? (
                <span className="row" style={{ gap: 6 }}>
                  <button className="link" onClick={() => onAnswer('reject', t.cid)}>
                    decline
                  </button>
                  <button className="mini" onClick={() => onAnswer('accept', t.cid)}>
                    Accept
                  </button>
                </span>
              ) : (
                <button className="link" onClick={() => onAnswer('withdraw', t.cid)}>
                  take back
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Balances({ state, onSend, onReceive, onAnswer }: { state: WalletState; onSend: (token?: string) => void; onReceive: () => void; onAnswer: (kind: 'accept' | 'reject' | 'withdraw', id: string) => void }) {
  const { p, error, busy, load } = usePortfolio(state)
  const acc = state.account!
  const net = networkById(state.networkId)
  const cc = p?.assets.find((a) => a.label === 'CC')
  const others = p?.assets.filter((a) => a !== cc) ?? []
  return (
    <>
      <div className="card hero">
        <div className="row" style={{ alignItems: 'center' }}>
          <span className="label">Balance on {net?.label}</span>
          <button className="link" style={{ marginLeft: 'auto' }} onClick={() => void load()} disabled={busy} aria-label="Refresh balances">
            {busy ? '…' : '↻ refresh'}
          </button>
        </div>
        <div className="figure">
          {p ? (cc?.amount ?? '0') : error ? '—' : <Spinner />} <small>CC</small>
        </div>
        {cc && cc.locked !== '0' && <span className="mono muted">+ {cc.locked} CC locked</span>}
        <div className="row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="mono muted" title={acc.partyId}>
            {shortParty(acc.partyId)}
          </span>
          <span style={{ marginLeft: 'auto' }}>
            <Copy text={acc.partyId} />
          </span>
        </div>
        <div className="row">
          <button className="btn" disabled={!p} onClick={() => onSend()}>
            ↗ Send
          </button>
          <button className="btn ghost" onClick={onReceive}>
            ↙ Receive
          </button>
        </div>
      </div>
      {error && <span className="error">{error}</span>}

      {p && (
        <>
          <Pending list={p.incoming} incoming onAnswer={onAnswer} />
          {others.length > 0 && (
            <div>
              <p className="eyebrow" style={{ marginBottom: 10 }}>
                Other tokens
              </p>
              <div className="list">
                {others.map((a) => (
                  <div key={`${a.instrument.id}@${a.instrument.admin}`}>
                    <span className="kv">
                      <span className="v">
                        {a.amount} {a.label}
                      </span>
                      <span className="mono muted" title={a.instrument.admin}>
                        by {shortParty(a.instrument.admin)}
                        {a.locked !== '0' ? ` · ${a.locked} locked` : ''}
                      </span>
                    </span>
                    {a.sendable && a.amount !== '0' ? (
                      <button className="link" onClick={() => onSend(`${a.instrument.id}@${a.instrument.admin}`)}>
                        send
                      </button>
                    ) : (
                      <span className="mono muted">view only</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <Pending list={p.outgoing} incoming={false} onAnswer={onAnswer} />
        </>
      )}
    </>
  )
}

export function Receive({ state, onClose }: { state: WalletState; onClose: () => void }) {
  const acc = state.account
  const net = networkById(state.networkId)
  return (
    <Shell bar={<Bar networkId={state.networkId} />} foot={<button className="btn ghost full" onClick={onClose}>Back</button>}>
      <p className="eyebrow">Receive</p>
      {acc ? (
        <>
          <div className="card hero">
            <span className="label">Your party on {net?.label}</span>
            <div className="party">{acc.partyId}</div>
            <Copy text={acc.partyId} label="copy party id" />
          </div>
          <div className="card">
            <div className="check">
              <i>✓</i> Give this id to whoever sends to you. It is public; it is not your key.
            </div>
            <div className="check">
              <i>✓</i> Transfers that need your yes show up on the home screen, under “Waiting for you”.
            </div>
            <div className="check">
              <i className="no">!</i> It only works on {net?.label}. On another network you have another party.
            </div>
          </div>
        </>
      ) : (
        <p className="small muted">Join {net?.label} first.</p>
      )}
    </Shell>
  )
}

export default function Home({
  state,
  setState,
  onSettings,
  onSend,
  onReceive,
  onAnswer,
}: {
  state: WalletState
  setState: (s: WalletState) => void
  onSettings: () => void
  onSend: (token?: string) => void
  onReceive: () => void
  onAnswer: (kind: 'accept' | 'reject' | 'withdraw', id: string) => void
}) {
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
        <Balances state={state} onSend={onSend} onReceive={onReceive} onAnswer={onAnswer} />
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
