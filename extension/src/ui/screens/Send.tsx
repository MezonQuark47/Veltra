// Sending tokens, and answering transfers, from inside the wallet.
//
//   form ──prepare──► review (what the wallet decoded and checked) ──confirm──► done
//
// The worker prepares the transaction, recomputes its hash and checks that it
// is the transfer typed here before the review is shown. The UI never sees
// the transaction bytes, only the summary and an id to confirm.

import { useEffect, useMemo, useState } from 'react'
import type { TransferDraft, TransferRequest, WalletState } from '../../shared/protocol.ts'
import type { AssetLine, Portfolio } from '../../shared/tokens.ts'
import { call } from '../bridge.ts'
import { Bar, Shell, Spinner, shortParty } from '../parts.tsx'
import { Transaction } from './Approve.tsx'

type Stage = { at: 'form' } | { at: 'review'; draft: TransferDraft } | { at: 'done'; draft: TransferDraft; updateId: string }

const VERB: Record<TransferRequest['kind'], string> = { send: 'Send', accept: 'Accept', reject: 'Decline', withdraw: 'Take back' }

const keyOf = (a: AssetLine) => `${a.instrument.id}@${a.instrument.admin}`

/** The confirm button wakes up a moment after the review shows. */
function useArmed(key: unknown) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    setArmed(false)
    const t = setTimeout(() => setArmed(true), 900)
    return () => clearTimeout(t)
  }, [key])
  return armed
}

function Review({ draft, me, onBack, onDone }: { draft: TransferDraft; me: string; onBack: () => void; onDone: (updateId: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [left, setLeft] = useState(() => Math.max(0, Math.round((draft.expiresAt - Date.now()) / 1000)))
  const armed = useArmed(draft.id)
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Math.round((draft.expiresAt - Date.now()) / 1000))), 1000)
    return () => clearInterval(t)
  }, [draft.expiresAt])
  const kind = draft.request.kind
  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      onDone((await call<{ updateId: string }>({ op: 'transfer:confirm', id: draft.id })).updateId)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const back = () => {
    void call({ op: 'transfer:discard', id: draft.id }).catch(() => {})
    onBack()
  }
  const toward = kind === 'send' || kind === 'withdraw' ? 'to' : 'from'
  return (
    <Shell
      bar={<Bar />}
      foot={
        <div className="row">
          <button className="btn ghost" disabled={busy} onClick={back}>
            Back
          </button>
          <button className="btn" disabled={busy || !armed || left === 0} onClick={confirm}>
            {busy ? <Spinner /> : left === 0 ? 'Expired' : VERB[kind]}
          </button>
        </div>
      }
    >
      <div className="card hero amount-card">
        <span className="label">{kind === 'send' ? 'You send' : kind === 'accept' ? 'You receive' : kind === 'reject' ? 'You decline' : 'You take back'}</span>
        <div className="figure">
          {draft.amount} <small>{draft.label}</small>
        </div>
        {draft.counterparty && (
          <span className="mono muted" title={draft.counterparty}>
            {toward} {shortParty(draft.counterparty)}
          </span>
        )}
        {draft.request.kind === 'send' && draft.request.memo && <span className="mono">“{draft.request.memo}”</span>}
      </div>
      <div className="card">
        <div className="check">
          <i>✓</i> This is the {kind === 'send' ? 'transfer you typed' : 'answer you chose'}: same {kind === 'send' ? 'receiver and amount' : 'action'}, from you
        </div>
      </div>
      <Transaction s={draft.summary} me={me} />
      {kind === 'send' && <p className="small muted">If the receiver has not pre-approved transfers, it waits for them to accept. Until then you can take it back from the home screen.</p>}
      <span className="mono muted">{left > 0 ? `Valid for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Expired: go back and prepare it again'}</span>
      {error && <span className="error">{error}</span>}
    </Shell>
  )
}

function Done({ draft, updateId, onClose }: { draft: TransferDraft; updateId: string; onClose: () => void }) {
  const kind = draft.request.kind
  return (
    <Shell bar={<Bar />} foot={<button className="btn full" onClick={onClose}>Back to wallet</button>}>
      <div className="center">
        <div className="done-mark">✓</div>
        <h2>
          {kind === 'send' ? 'Sent' : kind === 'accept' ? 'Received' : kind === 'reject' ? 'Declined' : 'Taken back'} <em>{draft.amount}</em> {draft.label}
        </h2>
        <p className="small">Signed by your key and settled on the ledger.</p>
        <span className="mono muted" title={updateId}>
          update {updateId.slice(0, 14)}…
        </span>
      </div>
    </Shell>
  )
}

/** Prepares an answer to a pending transfer, then shows it for review. */
export function Answer({ state, request, onClose }: { state: WalletState; request: Extract<TransferRequest, { instructionId: string }>; onClose: () => void }) {
  const [stage, setStage] = useState<Stage | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    call<TransferDraft>({ op: 'transfer:prepare', intent: request }).then((draft) => setStage({ at: 'review', draft }), (e: Error) => setError(e.message))
  }, [request.kind, request.instructionId])
  const me = state.account?.partyId ?? ''
  if (stage?.at === 'review') return <Review draft={stage.draft} me={me} onBack={onClose} onDone={(updateId) => setStage({ at: 'done', draft: stage.draft, updateId })} />
  if (stage?.at === 'done') return <Done draft={stage.draft} updateId={stage.updateId} onClose={onClose} />
  return (
    <Shell bar={<Bar />} foot={error ? <button className="btn ghost full" onClick={onClose}>Back</button> : undefined}>
      <div className="center">
        {error ? (
          <>
            <h2>Could not prepare</h2>
            <p className="small">{error}</p>
          </>
        ) : (
          <>
            <Spinner />
            <p className="small muted">Preparing and checking the transaction…</p>
          </>
        )}
      </div>
    </Shell>
  )
}

export default function Send({ state, token, onClose }: { state: WalletState; token?: string; onClose: () => void }) {
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null)
  const [loadError, setLoadError] = useState('')
  const [pick, setPick] = useState(token ?? '')
  const [receiver, setReceiver] = useState('')
  const [amount, setAmount] = useState('')
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stage, setStage] = useState<Stage>({ at: 'form' })

  useEffect(() => {
    call<Portfolio>({ op: 'portfolio' }).then(setPortfolio, (e: Error) => setLoadError(e.message))
  }, [])
  const sendable = useMemo(() => (portfolio?.assets ?? []).filter((a) => a.sendable && a.amount !== '0'), [portfolio])
  const asset = sendable.find((a) => keyOf(a) === pick) ?? sendable[0]
  const me = state.account?.partyId ?? ''

  if (stage.at === 'review') return <Review draft={stage.draft} me={me} onBack={() => setStage({ at: 'form' })} onDone={(updateId) => setStage({ at: 'done', draft: stage.draft, updateId })} />
  if (stage.at === 'done') return <Done draft={stage.draft} updateId={stage.updateId} onClose={onClose} />

  const review = async () => {
    if (!asset) return
    setBusy(true)
    setError('')
    try {
      const draft = await call<TransferDraft>({ op: 'transfer:prepare', intent: { kind: 'send', instrument: asset.instrument, receiver, amount, memo } })
      setStage({ at: 'review', draft })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Shell
      bar={<Bar />}
      foot={
        <div className="row">
          <button className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy || !asset || !receiver.trim() || !amount.trim()} onClick={review}>
            {busy ? <Spinner /> : 'Review'}
          </button>
        </div>
      }
    >
      <div>
        <p className="eyebrow">Send</p>
      </div>
      {!portfolio && !loadError && (
        <div className="center">
          <Spinner />
        </div>
      )}
      {loadError && <span className="error">{loadError}</span>}
      {portfolio && !sendable.length && <p className="small muted">Nothing to send yet. Tokens you hold, and whose registry the wallet can reach on this network, show up here.</p>}
      {asset && (
        <>
          <div className="field">
            <label>Token</label>
            <select className="input" value={keyOf(asset)} onChange={(e) => setPick(e.target.value)}>
              {sendable.map((a) => (
                <option key={keyOf(a)} value={keyOf(a)}>
                  {a.label} · {a.amount} available
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>To (party id)</label>
            <textarea className="input short" rows={2} value={receiver} onChange={(e) => setReceiver(e.target.value)} spellCheck={false} placeholder="name::1220…" />
          </div>
          <div className="field">
            <label>
              Amount
              <button type="button" className="link" style={{ float: 'right' }} onClick={() => setAmount(asset.amount)}>
                max {asset.amount}
              </button>
            </label>
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} placeholder="0.0" />
          </div>
          <div className="field">
            <label>Memo (optional, visible to the receiver)</label>
            <input className="input" value={memo} maxLength={140} onChange={(e) => setMemo(e.target.value)} />
          </div>
        </>
      )}
      {error && <span className="error">{error}</span>}
    </Shell>
  )
}
