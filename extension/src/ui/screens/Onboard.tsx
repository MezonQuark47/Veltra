import { useMemo, useState } from 'react'
import { isValidMnemonic, newMnemonic, normalizeMnemonic } from '../../shared/keys.ts'
import type { WalletState } from '../../shared/protocol.ts'
import { passphraseStrength } from '../../shared/vault.ts'
import { call } from '../bridge.ts'
import { CopyPhrase, Logo, Passphrase, Shell, Spinner, Steps } from '../parts.tsx'

export function Welcome({ onCreate, onImport }: { onCreate: () => void; onImport: () => void }) {
  return (
    <Shell
      foot={
        <>
          <button className="btn full" onClick={onCreate}>
            Create a new wallet
          </button>
          <button className="btn ghost full" onClick={onImport}>
            I have a recovery phrase
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 14, paddingTop: 4 }}>
        <Logo className="big-v" />
        <p className="eyebrow">Canton Network wallet</p>
        <h1>
          Your keys.
          <br />
          <em>Your swaps.</em>
        </h1>
        <p>Veltra Wallet keeps your signing key in this browser, encrypted with your passphrase. Every transaction is decoded and checked here before you sign it.</p>
        <div className="card">
          <div className="check">
            <i>✓</i> The key never leaves this device
          </div>
          <div className="check">
            <i>✓</i> Hashes recomputed locally, never taken on trust
          </div>
          <div className="check">
            <i>✓</i> Every site asks before it connects or signs
          </div>
        </div>
      </div>
    </Shell>
  )
}

function pickIndices(n: number, count: number): number[] {
  const out = new Set<number>()
  const r = new Uint32Array(1)
  while (out.size < count) {
    crypto.getRandomValues(r)
    out.add(r[0] % n)
  }
  return [...out].sort((a, b) => a - b)
}

export function Create({ onDone, onBack }: { onDone: (s: WalletState) => void; onBack: () => void }) {
  const mnemonic = useMemo(() => newMnemonic(), [])
  const words = mnemonic.split(' ')
  const ask = useMemo(() => pickIndices(words.length, 3), [words.length])
  const [step, setStep] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [answers, setAnswers] = useState<string[]>(['', '', ''])
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const confirmed = ask.every((idx, i) => answers[i].trim().toLowerCase() === words[idx])
  const passOk = passphraseStrength(pass).ok && pass === pass2

  const create = async () => {
    setBusy(true)
    setError('')
    try {
      onDone(await call<WalletState>({ op: 'create', mnemonic, passphrase: pass }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const steps = [
    {
      body: (
        <>
          <p className="eyebrow">Before you start</p>
          <h2>
            24 words are <em>the wallet.</em>
          </h2>
          <p>Next you will see your recovery phrase. Anyone who has it controls your funds, and without it nobody, including Veltra, can restore them.</p>
          <div className="card">
            <div className="check">
              <i>1</i> Write it on paper, in order
            </div>
            <div className="check">
              <i>2</i> Never type it into a website or a chat
            </div>
            <div className="check">
              <i>3</i> Never take a screenshot of it
            </div>
          </div>
        </>
      ),
      foot: (
        <button className="btn full" onClick={() => setStep(1)}>
          Show my recovery phrase
        </button>
      ),
    },
    {
      body: (
        <>
          <p className="eyebrow">Recovery phrase</p>
          <h2>Write these down</h2>
          <div className={`words ${revealed ? '' : 'hidden'}`}>
            {words.map((w, i) => (
              <span key={i}>
                <b>{i + 1}</b>
                {w}
              </span>
            ))}
            {!revealed && (
              <div className="reveal">
                <button className="btn ghost" onClick={() => setRevealed(true)}>
                  Reveal
                </button>
              </div>
            )}
          </div>
          {revealed && <CopyPhrase phrase={mnemonic} />}
          <p className="small muted">Make sure nobody is looking at your screen.</p>
        </>
      ),
      foot: (
        <button className="btn full" disabled={!revealed} onClick={() => setStep(2)}>
          I wrote it down
        </button>
      ),
    },
    {
      body: (
        <>
          <p className="eyebrow">Check</p>
          <h2>Type these words</h2>
          {ask.map((idx, i) => (
            <div className="field" key={idx}>
              <label>Word {idx + 1}</label>
              <input
                className="input"
                value={answers[i]}
                onChange={(e) => setAnswers((a) => a.map((x, j) => (j === i ? e.target.value : x)))}
                autoComplete="off"
                spellCheck={false}
                autoFocus={i === 0}
              />
            </div>
          ))}
        </>
      ),
      foot: (
        <>
          <button className="btn full" disabled={!confirmed} onClick={() => setStep(3)}>
            Continue
          </button>
          <button className="link" onClick={() => setStep(1)}>
            ← see the phrase again
          </button>
        </>
      ),
    },
    {
      body: (
        <>
          <p className="eyebrow">Passphrase</p>
          <h2>Lock it on this device</h2>
          <p className="small">You type this to unlock the wallet. It encrypts the key in this browser; it is not your recovery phrase.</p>
          <Passphrase value={pass} onChange={setPass} meter autoFocus />
          <Passphrase value={pass2} onChange={setPass2} label="Repeat it" />
          {pass2 && pass !== pass2 && <span className="error">The two do not match</span>}
          {error && <span className="error">{error}</span>}
        </>
      ),
      foot: (
        <button className="btn full" disabled={!passOk || busy} onClick={create}>
          {busy ? <Spinner /> : 'Create wallet'}
        </button>
      ),
    },
  ]

  return (
    <Shell foot={steps[step].foot}>
      <div className="row" style={{ alignItems: 'center' }}>
        <button className="link" onClick={() => (step ? setStep(step - 1) : onBack())}>
          ← back
        </button>
        <div style={{ flex: 1 }}>
          <Steps at={step} of={steps.length} />
        </div>
      </div>
      {steps[step].body}
    </Shell>
  )
}

export function Import({ onDone, onBack }: { onDone: (s: WalletState) => void; onBack: () => void }) {
  const [phrase, setPhrase] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const valid = isValidMnemonic(phrase)
  const count = normalizeMnemonic(phrase) ? normalizeMnemonic(phrase).split(' ').length : 0
  const ok = valid && passphraseStrength(pass).ok && pass === pass2

  const go = async () => {
    setBusy(true)
    setError('')
    try {
      onDone(await call<WalletState>({ op: 'create', mnemonic: phrase, passphrase: pass }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Shell
      foot={
        <button className="btn full" disabled={!ok || busy} onClick={go}>
          {busy ? <Spinner /> : 'Restore wallet'}
        </button>
      }
    >
      <button className="link" onClick={onBack}>
        ← back
      </button>
      <p className="eyebrow">Restore</p>
      <h2>Enter your recovery phrase</h2>
      <div className="field">
        <label>
          Recovery phrase <span style={{ float: 'right' }}>{count} words</span>
        </label>
        <textarea className="input" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" spellCheck={false} autoFocus />
        {count >= 12 && !valid && <span className="error">Not a valid recovery phrase</span>}
      </div>
      <Passphrase value={pass} onChange={setPass} meter />
      <Passphrase value={pass2} onChange={setPass2} label="Repeat it" />
      {error && <span className="error">{error}</span>}
    </Shell>
  )
}
