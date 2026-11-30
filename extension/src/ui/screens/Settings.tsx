import { useEffect, useState } from 'react'
import { AUTO_LOCK_CHOICES, type WalletState } from '../../shared/protocol.ts'
import { call } from '../bridge.ts'
import { Bar, CopyPhrase, Passphrase, Shell, Spinner } from '../parts.tsx'

const VERSION = typeof chrome !== 'undefined' && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : 'dev'

export default function Settings({ state, setState, onBack }: { state: WalletState; setState: (s: WalletState) => void; onBack: () => void }) {
  const [panel, setPanel] = useState<'none' | 'reveal' | 'reset'>('none')
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [phrase, setPhrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // the phrase disappears on its own after a minute
  useEffect(() => {
    if (!phrase) return
    const t = setTimeout(() => setPhrase(''), 60_000)
    return () => clearTimeout(t)
  }, [phrase])

  const open = (p: typeof panel) => {
    setPanel(p)
    setPass('')
    setConfirm('')
    setPhrase('')
    setError('')
  }

  const reveal = async () => {
    setBusy(true)
    setError('')
    try {
      setPhrase(await call<string>({ op: 'reveal', passphrase: pass }))
      setPass('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const reset = async () => {
    setBusy(true)
    setError('')
    try {
      setState(await call<WalletState>({ op: 'reset', passphrase: pass }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Shell bar={<Bar networkId={state.networkId} />} foot={<button className="btn ghost full" onClick={onBack}>Done</button>}>
      <p className="eyebrow">Settings</p>

      <div className="field">
        <label>Lock automatically after</label>
        <div className="row">
          {AUTO_LOCK_CHOICES.map((m) => (
            <button key={m} className={`btn ${state.autoLockMinutes === m ? '' : 'ghost'}`} style={{ padding: '10px 6px' }} onClick={async () => setState(await call<WalletState>({ op: 'setAutoLock', minutes: m }))}>
              {m}m
            </button>
          ))}
        </div>
      </div>

      <div className="list">
        <div>
          <span className="kv">
            <span>Recovery phrase</span>
            <span className="mono muted">needs your passphrase</span>
          </span>
          <button className="link" onClick={() => open(panel === 'reveal' ? 'none' : 'reveal')}>
            {panel === 'reveal' ? 'close' : 'show'}
          </button>
        </div>
        {panel === 'reveal' && (
          <div style={{ display: 'grid', gap: 10 }}>
            {phrase ? (
              <>
                <div className="words">
                  {phrase.split(' ').map((w, i) => (
                    <span key={i}>
                      <b>{i + 1}</b>
                      {w}
                    </span>
                  ))}
                </div>
                <CopyPhrase phrase={phrase} />
              </>
            ) : (
              <>
                <Passphrase value={pass} onChange={setPass} autoFocus />
                <button className="btn full" disabled={!pass || busy} onClick={reveal}>
                  {busy ? <Spinner /> : 'Show phrase'}
                </button>
              </>
            )}
          </div>
        )}
        <div>
          <span className="kv">
            <span>Remove this wallet</span>
            <span className="mono muted">from this browser only</span>
          </span>
          <button className="link" onClick={() => open(panel === 'reset' ? 'none' : 'reset')}>
            {panel === 'reset' ? 'close' : 'remove'}
          </button>
        </div>
        {panel === 'reset' && (
          <div style={{ display: 'grid', gap: 10 }}>
            <p className="small">The encrypted key and every site permission are deleted from this browser. Your parties stay on the network; only your recovery phrase can bring them back.</p>
            <Passphrase value={pass} onChange={setPass} autoFocus />
            <div className="field">
              <label>Type REMOVE to confirm</label>
              <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            <button className="btn danger full" disabled={!pass || confirm !== 'REMOVE' || busy} onClick={reset}>
              {busy ? <Spinner /> : 'Remove wallet'}
            </button>
          </div>
        )}
        {error && <span className="error">{error}</span>}
      </div>

      <div className="kv">
        <span className="label">Key fingerprint</span>
        <span className="v">{state.fingerprint}</span>
      </div>
      <span className="mono muted">Veltra Wallet {VERSION}</span>
    </Shell>
  )
}
