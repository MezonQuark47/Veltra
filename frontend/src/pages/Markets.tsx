// Markets: every pool the swap venue runs on this network, live, and how
// Veltra sends a swap there. Read straight from the venue's public API; no
// wallet needed.

import { motion } from 'motion/react'
import { sameInstrument } from '../../../shared/cantex.ts'
import { NETWORK, VENUE } from '../ledger/network.ts'
import { openPair } from '../swap/handoff.ts'
import { useMarket } from '../swap/market.tsx'
import { SceneStage } from '../three/stage.tsx'
import { Panel, Rolling, SkeletonList, TokenIcon, fmt, fmtCompact } from '../ui/bits.tsx'

const rise = (delay: number) => ({
  initial: { y: '110%' },
  animate: { y: 0 },
  transition: { duration: 0.9, delay, ease: [0.16, 1, 0.3, 1] as const },
})

export default function Markets() {
  const market = useMarket()
  const pools = [...market.pools].sort((x, y) => Number(y.tvlCc) - Number(x.tvlCc))
  const depth = pools.reduce((s, p) => s + Number(p.tvlCc), 0)
  const ref = NETWORK.cantex ? market.prices[NETWORK.cantex.referenceMarket]?.price : undefined
  const loading = market.status === 'loading'
  // a pool opens on the swap page with its pair, Canton Coin as the side you send
  const trade = (p: (typeof pools)[number]) => {
    const ccFirst = !!market.cc && sameInstrument(p.b, market.cc)
    if (ccFirst) openPair(p.b, p.a)
    else openPair(p.a, p.b)
    window.location.hash = 'swap'
  }

  return (
    <div className="page page-markets">
      <section className="board-head">
        <div className="board-title">
          <p className="eyebrow">Markets · {NETWORK.label}</p>
          <h1 className="display">
            <motion.span className="line" {...rise(0)}>
              Every pool,
            </motion.span>
            <motion.span className="line accent" {...rise(0.08)}>
              <em>live.</em>
            </motion.span>
          </h1>
          <p className="lede">
            {VENUE
              ? `Swaps on Veltra fill at ${VENUE}. These are its pools right now, refreshed every 15 seconds. Nothing here needs a wallet.`
              : 'This network runs the Veltra pool; its reserves are on the Liquidity page.'}
          </p>
        </div>
        <SceneStage scene="markets" className="board-stage" />
        <dl className="readout">
          <div>
            <dt>Pools</dt>
            <dd>{loading ? '…' : pools.length}</dd>
          </div>
          <div>
            <dt>Liquidity</dt>
            <dd>{loading ? '…' : <><Rolling value={depth} digits={0} /> <small>CC</small></>}</dd>
          </div>
          {ref !== undefined && (
            <div>
              <dt>Canton Coin</dt>
              <dd>
                {fmt(ref, 4)} <small>USD</small>
              </dd>
            </div>
          )}
        </dl>
      </section>

      <Panel delay={0.15} className="board">
        <header className="card-head">
          <h3>Pools</h3>
          <span className="muted small">deepest first · pick one to swap</span>
        </header>
        {loading ? (
          <SkeletonList rows={4} />
        ) : pools.length === 0 ? (
          <p className="muted">{VENUE ? `${VENUE} lists no pools on ${NETWORK.label} right now.` : 'No venue pools on this network.'}</p>
        ) : (
          <table className="board-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Pair</th>
                <th>Price</th>
                <th>Liquidity</th>
                <th>Share</th>
                <th>Fee</th>
                <th aria-label="Swap" />
              </tr>
            </thead>
            <tbody>
              {pools.map((p, n) => {
                const share = depth ? (Number(p.tvlCc) / depth) * 100 : 0
                return (
                  <tr key={p.poolId} onClick={() => trade(p)}>
                    <td className="mono muted">{String(n + 1).padStart(2, '0')}</td>
                    <td>
                      <span className="market-pair">
                        <span className="market-icons" aria-hidden>
                          <TokenIcon symbol={p.a.symbol} size={24} />
                          <TokenIcon symbol={p.b.symbol} size={24} />
                        </span>
                        <span className="strong">
                          {p.a.symbol} / {p.b.symbol}
                        </span>
                      </span>
                    </td>
                    <td className="mono">
                      {fmt(Number(p.price), Number(p.price) < 1 ? 6 : 4)} <span className="muted">{p.b.symbol}</span>
                    </td>
                    <td className="mono">{fmtCompact(Number(p.tvlCc))} CC</td>
                    <td>
                      <span className="share" aria-label={`${fmt(share, 1)}% of all liquidity`}>
                        <i style={{ width: `${Math.max(2, share)}%` }} />
                      </span>
                      <span className="mono muted small">{fmt(share, 1)}%</span>
                    </td>
                    <td className="mono">{fmt(Number(p.feeRate) * 100, 2)}%</td>
                    <td>
                      <button type="button" className="go" onClick={(e) => (e.stopPropagation(), trade(p))}>
                        Swap
                        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
                          <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Panel>

      <section className="runway" aria-label="How your swap gets there">
        <p className="eyebrow">How your swap gets there</p>
        <ol>
          <li>
            <span className="num">01</span>
            <span className="strong">Your wallet</span>
            <span className="muted small">You sign one transfer. Veltra never holds your keys or your funds.</span>
          </li>
          <li>
            <span className="num">02</span>
            <span className="strong">{NETWORK.proxy ? 'Veltra’s proxy' : 'A plain transfer'}</span>
            <span className="muted small">
              {NETWORK.proxy
                ? 'The transfer runs inside a contract Veltra co-signs. It cannot change the amount or the receiver.'
                : `Veltra’s proxy is not published on ${NETWORK.label} yet, so the transfer goes straight to the venue.`}
            </span>
          </li>
          <li>
            <span className="num">03</span>
            <span className="strong">{VENUE ?? 'The Veltra pool'}</span>
            <span className="muted small">Fills the swap and sends the output back to your wallet.</span>
          </li>
        </ol>
      </section>
    </div>
  )
}
