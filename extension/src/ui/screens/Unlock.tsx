import { useEffect, useState } from 'react'
import type { WalletState } from '../../shared/protocol.ts'
import { call } from '../bridge.ts'
import { Bar, Logo, Passphrase, Shell, Spinner } from '../parts.tsx'

export function useUnlock(onUnlocked: (s: WalletState) => void) {
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (!pass) return
    setBusy(true)
    setError('')
    try {
      const s = await call<WalletState>({ op: 'unlock', passphrase: pass })
      setPass('')
      onUnlocked(s)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { pass, setPass, busy, error, submit }
}

export default function Unlock({ state, onUnlocked }: { state: WalletState; onUnlocked: (s: WalletState) => void }) {
  const u = useUnlock(onUnlocked)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!state.lockedUntil) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [state.lockedUntil])
  const wait = state.lockedUntil && state.lockedUntil > now ? Math.ceil((state.lockedUntil - now) / 1000) : 0

  return (
    <Shell
      bar={<Bar networkId={state.networkId} />}
      foot={
        <button className="btn full" disabled={!u.pass || u.busy || wait > 0} onClick={u.submit}>
          {u.busy ? <Spinner /> : wait ? `Wait ${wait} s` : 'Unlock'}
        </button>
      }
    >
      <form
        style={{ display: 'grid', gap: 18, paddingTop: 30 }}
        onSubmit={(e) => {
          e.preventDefault()
          void u.submit()
        }}
      >
        <Logo className="big-v" />
        <h1>
          Welcome
          <br />
          <em>back.</em>
        </h1>
        <Passphrase value={u.pass} onChange={u.setPass} autoFocus />
        {u.error && <span className="error">{u.error}</span>}
      </form>
    </Shell>
  )
}
