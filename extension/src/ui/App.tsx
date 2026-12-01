import { useCallback, useEffect, useState } from 'react'
import type { WalletState } from '../shared/protocol.ts'
import { call } from './bridge.ts'
import { Shell, Spinner } from './parts.tsx'
import Approve from './screens/Approve.tsx'
import Home, { Receive } from './screens/Home.tsx'
import Send, { Answer } from './screens/Send.tsx'
import { Create, Import, Welcome } from './screens/Onboard.tsx'
import Settings from './screens/Settings.tsx'
import Unlock from './screens/Unlock.tsx'

function useRoute(): [string, (r: string) => void] {
  const [route, setRoute] = useState(() => location.hash.slice(1) || '/')
  useEffect(() => {
    const on = () => setRoute(location.hash.slice(1) || '/')
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return [route, (r) => (location.hash = r)]
}

export default function App() {
  const [route, go] = useRoute()
  const [state, setState] = useState<WalletState | null>(null)
  const refresh = useCallback(() => call<WalletState>({ op: 'state' }).then(setState), [])
  useEffect(() => {
    void refresh()
  }, [refresh, route])
  // a window left open (the welcome tab, the popup) shows fresh state when it comes back
  useEffect(() => {
    const on = () => document.visibilityState === 'visible' && void refresh()
    window.addEventListener('focus', on)
    document.addEventListener('visibilitychange', on)
    return () => {
      window.removeEventListener('focus', on)
      document.removeEventListener('visibilitychange', on)
    }
  }, [refresh])

  if (route.startsWith('/approve/')) return <Approve id={route.slice('/approve/'.length)} state={state} refresh={refresh} />
  if (!state)
    return (
      <Shell>
        <div className="center">
          <Spinner />
        </div>
      </Shell>
    )
  if (!state.hasVault) {
    if (route === '/create') return <Create onDone={(s) => (setState(s), go('/'))} onBack={() => go('/')} />
    if (route === '/import') return <Import onDone={(s) => (setState(s), go('/'))} onBack={() => go('/')} />
    return <Welcome onCreate={() => go('/create')} onImport={() => go('/import')} />
  }
  if (!state.unlocked) return <Unlock state={state} onUnlocked={setState} />
  if (route === '/settings') return <Settings state={state} setState={setState} onBack={() => go('/')} />
  if (state.account) {
    if (route === '/receive') return <Receive state={state} onClose={() => go('/')} />
    if (route === '/send' || route.startsWith('/send/')) return <Send state={state} token={route.startsWith('/send/') ? decodeURIComponent(route.slice(6)) : undefined} onClose={() => go('/')} />
    const answer = /^\/answer\/(accept|reject|withdraw)\/(.+)$/.exec(route)
    if (answer) return <Answer key={route} state={state} request={{ kind: answer[1] as 'accept' | 'reject' | 'withdraw', instructionId: decodeURIComponent(answer[2]) }} onClose={() => go('/')} />
  }
  return (
    <Home
      state={state}
      setState={setState}
      onSettings={() => go('/settings')}
      onSend={(token) => go(token ? `/send/${encodeURIComponent(token)}` : '/send')}
      onReceive={() => go('/receive')}
      onAnswer={(kind, id) => go(`/answer/${kind}/${encodeURIComponent(id)}`)}
    />
  )
}
