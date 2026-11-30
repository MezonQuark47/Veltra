import { useEffect, useState, type ReactNode } from 'react'
import { NETWORKS, networkById } from '../shared/networks.ts'
import { call } from './bridge.ts'
import { passphraseStrength } from '../shared/vault.ts'

export function Logo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="12 14 40 36" aria-hidden>
      <path d="M52 14H42L29 50h8z" fill="var(--ice)" />
      <path d="M12 14h10l13 36h-8z" fill="var(--volt)" />
    </svg>
  )
}

export function Bar({ networkId, onNetwork }: { networkId?: string; onNetwork?: (id: string) => void }) {
  const net = networkId ? networkById(networkId) : undefined
  return (
    <header className="bar">
      <span className="brand">
        <Logo /> Veltra
      </span>
      {net && (
        <label className={`net ${net.enabled ? '' : 'off'}`} title={net.note}>
          <i />
          {onNetwork ? (
            <select value={net.id} onChange={(e) => onNetwork(e.target.value)} aria-label="Network">
              {NETWORKS.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                  {n.enabled ? '' : ' (soon)'}
                </option>
              ))}
            </select>
          ) : (
            net.label
          )}
        </label>
      )}
    </header>
  )
}

export function Shell({ bar, children, foot }: { bar?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="shell">
      {bar ?? <Bar />}
      <main className="body">{children}</main>
      <footer className="foot">{foot}</footer>
    </div>
  )
}

export function Steps({ at, of }: { at: number; of: number }) {
  return (
    <div className="steps" aria-label={`Step ${at + 1} of ${of}`}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i <= at ? 'on' : ''} />
      ))}
    </div>
  )
}

export function Passphrase({ value, onChange, label = 'Passphrase', meter, autoFocus }: { value: string; onChange: (v: string) => void; label?: string; meter?: boolean; autoFocus?: boolean }) {
  const [show, setShow] = useState(false)
  const s = passphraseStrength(value)
  const level = !value ? 0 : !s.ok ? (s.bits < 30 ? 1 : 2) : s.bits >= 80 ? 4 : 3
  return (
    <div className="field">
      <label>
        {label}{' '}
        <button type="button" className="link" style={{ float: 'right' }} onClick={() => setShow((v) => !v)}>
          {show ? 'hide' : 'show'}
        </button>
      </label>
      <input
        className="input"
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="new-password"
        spellCheck={false}
        autoFocus={autoFocus}
      />
      {meter && (
        <>
          <div className={`meter s${level}`}>
            <i />
            <i />
            <i />
            <i />
          </div>
          <span className="mono muted">{s.hint}</span>
        </>
      )}
    </div>
  )
}

export function shortParty(p: string): string {
  const [hint, fp] = p.split('::')
  return fp ? `${hint}::${fp.slice(0, 8)}…${fp.slice(-6)}` : p
}

export function Copy({ text, label = 'copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      className="link"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        })
      }}
    >
      {done ? 'copied ✓' : label}
    </button>
  )
}

// Copies the recovery phrase. The service worker wipes the clipboard a minute
// later, so it does not linger there; that works even after the popup has
// closed, which it does as soon as the user clicks somewhere else to paste.
const PHRASE_CLIPBOARD_S = 60

export function CopyPhrase({ phrase }: { phrase: string }) {
  const [left, setLeft] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!left) return
    const t = setTimeout(() => setLeft(left - 1), 1000)
    return () => clearTimeout(t)
  }, [left])
  const copy = async () => {
    setFailed(false)
    try {
      await navigator.clipboard.writeText(phrase)
      setLeft(PHRASE_CLIPBOARD_S)
      await call({ op: 'clipboard:clearLater' }).catch(() => {})
    } catch {
      setFailed(true)
    }
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <button type="button" className="btn ghost full" onClick={() => void copy()}>
        {left ? `Copied · clipboard clears in ${left} s` : 'Copy recovery phrase'}
      </button>
      {failed && <span className="error">Could not copy. Write the words down instead.</span>}
      <span className="mono muted">Paste it only into a safe place you control. Other apps on this computer can read the clipboard.</span>
    </div>
  )
}

export function Spinner() {
  return <span className="spinner" aria-label="Working" />
}
