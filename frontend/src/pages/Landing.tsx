// The landing, told as one run from your wallet to a landed swap:
//   hero      the wordmark splits open around the V
//   band      two lines of type that lean and speed up with your scroll
//   the run   five stations on a track that slides sideways while you scroll
//   wallet    Veltra Wallet, a device that changes as you read the steps
//   numbers   live figures from the venue's pools
//   finale    a live quote and the way in
// Every number on the page is live, from the venue's public pools.

import { motion, useAnimationFrame, useInView, useMotionValue, useMotionValueEvent, useScroll, useSpring, useTransform, useVelocity, type MotionValue } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toNumber } from '../../../shared/decimal.ts'
import { useDex } from '../ledger/dex.tsx'
import { NETWORK, VENUE } from '../ledger/network.ts'
import { useMarket } from '../swap/market.tsx'
import { landingStage } from '../three/stageBus.ts'
import { fmtCompact } from '../ui/bits.tsx'
import { scrollToTarget } from '../ui/smooth.ts'

type Go = (tab: 'swap' | 'liquidity') => void

const ease = [0.22, 1, 0.36, 1] as const
const REPO = 'https://github.com/mezonquark47/veltra'

export default function Landing({ go }: { go: Go }) {
  useStoryProgress()
  return (
    <div className="lv">
      <Hud />
      <Hero go={go} />
      <Band />
      <Run />
      <WalletShow />
      <Numbers />
      <Finale go={go} />
    </div>
  )
}

// The whole page's scroll, 0..1, for the 3D scene.
function useStoryProgress() {
  const { scrollYProgress } = useScroll()
  useEffect(() => {
    landingStage.active = true
    landingStage.value = scrollYProgress.get()
    return () => {
      landingStage.active = false
      landingStage.value = 0
    }
  }, [scrollYProgress])
  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    landingStage.value = v
  })
}

// Scroll speed, smoothed, in px/s.
function useScrollSpeed() {
  const { scrollY } = useScroll()
  return useSpring(useVelocity(scrollY), { damping: 50, stiffness: 400 })
}

// ---------------------------------------------------------------- HUD

// A thin gauge on the right edge: how far down the run you are, and how fast.
function Hud() {
  const { scrollYProgress } = useScroll()
  const speed = useScrollSpeed()
  const fill = useTransform(scrollYProgress, [0, 1], ['0%', '100%'])
  const [v, setV] = useState('0.00')
  useMotionValueEvent(speed, 'change', (s) => setV(Math.min(9.99, Math.abs(s) / 1000).toFixed(2)))
  // portalled: the page sits in an animated (transformed) wrapper, which would
  // pin a fixed element to the wrapper instead of the screen
  return createPortal(
    <div className="lv-hud" aria-hidden>
      <span className="lv-hud-k">v</span>
      <div className="lv-hud-bar">
        <motion.i style={{ height: fill }} />
      </div>
      <span className="lv-hud-v">{v}</span>
    </div>,
    document.body,
  )
}

// ---------------------------------------------------------------- hero

function Hero({ go }: { go: Go }) {
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const left = useTransform(scrollYProgress, [0, 1], ['0vw', '-42vw'])
  const right = useTransform(scrollYProgress, [0, 1], ['0vw', '42vw'])
  const fade = useTransform(scrollYProgress, [0, 0.55], [1, 0])
  const rise = useTransform(scrollYProgress, [0, 1], [0, -120])
  return (
    <section ref={ref} className="lv-hero">
      <motion.div className="lv-hero-top" style={{ opacity: fade }}>
        <p className="lv-tag">
          <span className="lv-tick" /> Swaps on the Canton Network
        </p>
        <LiveBadge />
      </motion.div>

      <motion.div className="lv-hero-mid" style={{ opacity: fade, y: rise }}>
        <motion.p className="lv-claim" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease, delay: 0.5 }}>
          Move tokens <em>at Canton speed.</em>
        </motion.p>
        <motion.div className="lv-hero-cta" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease, delay: 0.65 }}>
          <button className="lv-btn" onClick={() => go('swap')}>
            Launch a swap <span aria-hidden>↗</span>
          </button>
          <button className="lv-link" onClick={() => scrollToTarget(document.getElementById('lv-run')!)}>
            Ride the run ↓
          </button>
        </motion.div>
      </motion.div>

      <h1 className="lv-word" aria-label="Veltra">
        <motion.span style={{ x: left }} aria-hidden>
          {[...'VEL'].map((c, i) => (
            <motion.b key={i} initial={{ y: '105%' }} animate={{ y: 0 }} transition={{ duration: 1.1, ease, delay: 0.05 * i }}>
              {c}
            </motion.b>
          ))}
        </motion.span>
        <motion.span style={{ x: right }} aria-hidden>
          {[...'TRA'].map((c, i) => (
            <motion.b key={i} initial={{ y: '105%' }} animate={{ y: 0 }} transition={{ duration: 1.1, ease, delay: 0.15 + 0.05 * i }}>
              {c}
            </motion.b>
          ))}
        </motion.span>
      </h1>
    </section>
  )
}

function LiveBadge() {
  const market = useMarket()
  const { status } = useDex()
  const live = VENUE ? market.status === 'ready' : status === 'ready'
  return (
    <p className={`lv-live ${live ? '' : 'off'}`}>
      <span className="lv-pip" />
      {live ? 'live' : 'connecting'} · {NETWORK.label}
    </p>
  )
}

// ---------------------------------------------------------------- band

const BAND_A = ['Swap', 'Guard', 'Sign', 'Land']
const BAND_B = ['No account', 'No Veltra fee', 'No custody', 'One signature']

function Band() {
  const speed = useScrollSpeed()
  const skew = useTransform(speed, [-3000, 0, 3000], [10, 0, -10])
  return (
    <section className="lv-band" aria-label="Swap, guard, sign, land. No account, no Veltra fee, no custody, one signature.">
      <BandRow words={BAND_A} dir={1} speed={speed} skew={skew} big />
      <BandRow words={BAND_B} dir={-1} speed={speed} skew={skew} />
    </section>
  )
}

// One endless line: the words twice over, moved between -50% and 0 so it wraps
// without a seam. It drifts on its own and races when the page moves.
function BandRow({ words, dir, speed, skew, big }: { words: string[]; dir: 1 | -1; speed: MotionValue<number>; skew: MotionValue<number>; big?: boolean }) {
  const x = useMotionValue(dir > 0 ? 0 : -50)
  useAnimationFrame((_, delta) => {
    const boost = 1 + Math.min(8, Math.abs(speed.get()) / 350)
    let n = x.get() - dir * delta * 0.0022 * boost
    if (n <= -50) n += 50
    if (n > 0) n -= 50
    x.set(n)
  })
  const tx = useTransform(x, (v) => `${v}%`)
  const run = [...words, ...words, ...words]
  return (
    <motion.div className={`lv-row ${big ? 'big' : ''}`} style={{ skewX: skew }} aria-hidden>
      <motion.div className="lv-row-in" style={{ x: tx }}>
        {[0, 1].map((k) => (
          <span key={k}>
            {run.map((w, i) => (
              <span key={i} className={i % 2 ? 'out' : ''}>
                {w}
                <i>/</i>
              </span>
            ))}
          </span>
        ))}
      </motion.div>
    </motion.div>
  )
}

// ---------------------------------------------------------------- the run

function useStations() {
  const market = useMarket()
  const depth = market.pools.reduce((s, p) => s + Number(p.tvlCc), 0)
  const venue = VENUE ?? 'the pool'
  return [
    {
      k: 'Wallet',
      h: 'Your keys stay yours.',
      p: 'Sign with Veltra Wallet, our own browser extension, or bring the Canton wallet you already use. Veltra never sees a key.',
      d: 'Veltra Wallet · Loop · CIP-0103',
    },
    {
      k: 'Quote',
      h: 'Live from the deepest pools.',
      p: `Veltra asks ${venue} for a price and refreshes it every few seconds while you type.`,
      d: market.tokens.length ? `${market.tokens.length} tokens live` : 'connecting…',
    },
    {
      k: 'Guard',
      h: 'Rebuilt from the reserves.',
      p: 'The quote is recomputed from the pools’ public reserves. If the two disagree, the swap button stays locked.',
      d: 'impact > 5% asks · > 30% refused',
    },
    {
      k: 'Sign',
      h: 'One transfer. Your signature.',
      p: 'Veltra prices it again the moment you press Swap, then hands your wallet one transfer that expires in 15 minutes.',
      d: 'valid for 15 min',
    },
    {
      k: 'Land',
      h: 'Tracked until it lands.',
      p: 'Veltra watches your balance until the output arrives, and keeps the history in your browser only.',
      d: depth ? `${fmtCompact(depth)} CC of liquidity` : `filled by ${venue}`,
    },
  ]
}

function Run() {
  const ref = useRef<HTMLElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const stations = useStations()
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] })
  const [distance, setDistance] = useState(0)
  useLayoutEffect(() => {
    const el = track.current
    if (!el) return
    const measure = () => setDistance(Math.max(0, el.scrollWidth - window.innerWidth))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])
  const x = useTransform(scrollYProgress, (p) => -p * distance)
  const fill = useTransform(scrollYProgress, [0, 1], ['0%', '100%'])
  const [at, setAt] = useState(0)
  useMotionValueEvent(scrollYProgress, 'change', (p) => setAt(Math.round(p * (stations.length - 1))))

  return (
    <section id="lv-run" ref={ref} className="lv-run" style={{ height: `${stations.length * 85}vh` }}>
      <div className="lv-run-pin">
        <header className="lv-run-head">
          <span className="lv-tag">
            <span className="lv-tick" /> The run
          </span>
          <div className="lv-run-line">
            <motion.i style={{ width: fill }} />
            {stations.map((s, i) => (
              <b key={s.k} className={i <= at ? 'on' : ''} style={{ left: `${(i / (stations.length - 1)) * 100}%` }} />
            ))}
          </div>
          <span className="lv-run-count">
            {String(at + 1).padStart(2, '0')} / {String(stations.length).padStart(2, '0')} · {stations[at].k}
          </span>
        </header>
        <motion.div ref={track} className="lv-track" style={{ x }}>
          <div className="lv-station lv-station-intro">
            <h2>
              From your wallet
              <br />
              <em>to a landed swap</em>
              <br />
              in five stops.
            </h2>
          </div>
          {stations.map((s, i) => (
            <article key={s.k} className={`lv-station ${i === at ? 'on' : ''}`}>
              <span className="lv-station-n">{String(i + 1).padStart(2, '0')}</span>
              <span className="lv-station-k">{s.k}</span>
              <h3>{s.h}</h3>
              <p>{s.p}</p>
              <span className="lv-station-d">{s.d}</span>
            </article>
          ))}
        </motion.div>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- wallet

const WALLET_STEPS = [
  {
    k: 'Create',
    h: 'Made on your device.',
    p: 'Your signing key is generated inside the extension. It is never sent anywhere, Veltra’s servers included.',
  },
  {
    k: 'Seal',
    h: 'Locked with your passphrase.',
    p: 'The key is stored encrypted with a passphrase only you know, and you write down a recovery phrase to bring it back on another device.',
  },
  {
    k: 'Join',
    h: 'Your own party on Canton.',
    p: 'The wallet becomes an external party on the network. A validator hosts it, but only your key can authorise what it does.',
  },
  {
    k: 'Swap',
    h: 'Checked, then signed.',
    p: 'Every transaction is prepared by the node, then decoded inside the wallet and its hash recomputed there, before your key signs anything.',
  },
]

function WalletShow() {
  const [step, setStep] = useState(0)
  return (
    <section className="lv-wallet">
      <div className="lv-wallet-pin">
        <p className="lv-tag">
          <span className="lv-tick" /> Veltra Wallet · browser extension
        </p>
        <Device step={step} />
      </div>
      <div className="lv-wallet-steps">
        <h2 className="lv-h2">
          A wallet <em>of our own.</em>
        </h2>
        {WALLET_STEPS.map((s, i) => (
          <WalletStep key={s.k} i={i} on={step === i} onEnter={setStep} {...s} />
        ))}
      </div>
    </section>
  )
}

function WalletStep({ i, k, h, p, on, onEnter }: { i: number; k: string; h: string; p: string; on: boolean; onEnter: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { margin: '-45% 0px -45% 0px' })
  const enter = useCallback(() => onEnter(i), [onEnter, i])
  useEffect(() => {
    if (inView) enter()
  }, [inView, enter])
  return (
    <div ref={ref} className={`lv-step ${on ? 'on' : ''}`}>
      <span className="lv-step-k">
        {String(i + 1).padStart(2, '0')} · {k}
      </span>
      <h3>{h}</h3>
      <p>{p}</p>
    </div>
  )
}

// The wallet as an object: one card that changes with the step being read.
// Illustrative only; nothing in it is a real key or party.
function Device({ step }: { step: number }) {
  return (
    <div className="lv-device" data-step={step}>
      <div className="lv-device-top">
        <svg viewBox="12 14 40 36" aria-hidden>
          <path d="M52 14H42L29 50h8z" fill="var(--ice)" />
          <path d="M12 14h10l13 36h-8z" fill="var(--volt)" />
        </svg>
        <span>Veltra Wallet</span>
        <i>{['new', 'sealed', 'on Canton', 'signing'][step]}</i>
      </div>
      <motion.div key={step} className="lv-device-body" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}>
        {step === 0 && (
          <>
            <span className="lv-device-l">signing key</span>
            <code className="lv-key">ed25519 · {'•'.repeat(18)}</code>
            <span className="lv-device-l">generated</span>
            <b>on this device</b>
          </>
        )}
        {step === 1 && (
          <>
            <span className="lv-device-l">recovery phrase</span>
            <div className="lv-words">
              {Array.from({ length: 12 }, (_, i) => (
                <span key={i}>
                  {i + 1}
                  <i />
                </span>
              ))}
            </div>
            <span className="lv-device-l">stored</span>
            <b>encrypted, inside the extension</b>
          </>
        )}
        {step === 2 && (
          <>
            <span className="lv-device-l">party</span>
            <code className="lv-key">you::1220{'•'.repeat(12)}</code>
            <span className="lv-device-l">authorised by</span>
            <b>your key only</b>
          </>
        )}
        {step === 3 && (
          <>
            <span className="lv-device-l">about to sign</span>
            <div className="lv-sign">
              <span>
                send <b>120 CC</b>
              </span>
              <span>
                to <b>{VENUE ?? 'the pool'}</b>
              </span>
              <span className="ok">✓ matches your swap</span>
            </div>
            <span className="lv-btn sm" aria-hidden>
              Sign
            </span>
          </>
        )}
      </motion.div>
      <div className="lv-device-dots">
        {WALLET_STEPS.map((s, i) => (
          <i key={s.k} className={i === step ? 'on' : ''} />
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- numbers

function Numbers() {
  const market = useMarket()
  const depth = market.pools.reduce((s, p) => s + Number(p.tvlCc), 0)
  return (
    <section className="lv-numbers">
      <h2 className="lv-h2">
        Live, <em>right now.</em>
      </h2>
      <div className="lv-figs">
        <Fig value={0} suffix="%" label="Veltra fee" />
        <Fig value={market.tokens.length} label={`tokens on ${VENUE ?? 'the pool'}`} />
        <Fig value={depth} compact label="CC of liquidity" />
        <Fig value={2} label="price guards per swap" />
      </div>
      <Ticker />
    </section>
  )
}

function Fig({ value, label, suffix = '', compact }: { value: number; label: string; suffix?: string; compact?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.6 })
  const n = useSpring(0, { damping: 40, stiffness: 90 })
  const [shown, setShown] = useState('0')
  useEffect(() => {
    if (inView) n.set(value)
  }, [inView, value, n])
  useMotionValueEvent(n, 'change', (v) => setShown(compact ? fmtCompact(v) : Math.round(v).toString()))
  return (
    <div ref={ref} className="lv-fig">
      <b>
        {shown}
        {suffix}
      </b>
      <span>{label}</span>
    </div>
  )
}

// The venue's pools as a running price line.
function Ticker() {
  const market = useMarket()
  const items = market.pools.map((p) => ({
    pair: `${p.a.symbol}/${p.b.symbol}`,
    price: Number(p.reserveA) > 0 ? Number(p.reserveB) / Number(p.reserveA) : 0,
  }))
  if (!items.length) return null
  const run = [...items, ...items, ...items, ...items]
  return (
    <div className="lv-ticker" aria-label="Pool prices">
      <div className="lv-ticker-in">
        {[0, 1].map((k) => (
          <span key={k} aria-hidden={k === 1}>
            {run.map((it, i) => (
              <span key={i}>
                <b>{it.pair}</b> {it.price.toLocaleString('en-US', { maximumSignificantDigits: 6 })}
              </span>
            ))}
          </span>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- finale

function Finale({ go }: { go: Go }) {
  return (
    <section className="lv-finale">
      <div className="lv-finale-copy">
        <h2 className="lv-h2 xl">
          Sign once.
          <br />
          <em>Land it.</em>
        </h2>
        <button className="lv-btn lg" onClick={() => go('swap')}>
          Open the exchange <span aria-hidden>↗</span>
        </button>
      </div>
      <QuickQuote go={go} />
      <footer className="lv-foot">
        <span>Veltra · {NETWORK.label}</span>
        <span>No account · No Veltra fee · No custody</span>
        <a href={REPO} target="_blank" rel="noreferrer">
          source ↗
        </a>
      </footer>
    </section>
  )
}

// What one Canton Coin fetches right now: from the venue's pools, or on
// LocalNet from the Veltra pool's reserves.
function QuickQuote({ go }: { go: Go }) {
  const market = useMarket()
  const { config, pools, instrument } = useDex()
  let from = 'CC'
  let to = '—'
  let price: number | undefined
  if (VENUE) {
    const cc = market.cc
    const pool = cc ? market.pools.find((p) => p.a.id === cc.id || p.b.id === cc.id) : undefined
    if (pool && cc) {
      const ccIsA = pool.a.id === cc.id
      to = (ccIsA ? pool.b : pool.a).symbol
      price = ccIsA ? Number(pool.reserveB) / Number(pool.reserveA) : Number(pool.reserveA) / Number(pool.reserveB)
    }
  } else {
    const pool = config?.pools[0]
    const live = pool ? pools.get(pool.poolId) : undefined
    if (pool) {
      from = instrument(pool.instrumentA).label
      to = instrument(pool.instrumentB).label
    }
    price = live && live.reserveA > 0n ? toNumber(live.reserveB) / toNumber(live.reserveA) : undefined
  }
  return (
    <div className="lv-quote">
      <span className="lv-device-l">right now</span>
      <div className="lv-quote-row">
        <b>1</b>
        <span className="lv-chip cc">{from}</span>
      </div>
      <div className="lv-quote-eq">=</div>
      <div className="lv-quote-row">
        <b>{price === undefined || !Number.isFinite(price) ? '—' : price.toLocaleString('en-US', { maximumSignificantDigits: 6 })}</b>
        <span className="lv-chip usd">{to}</span>
      </div>
      <button className="lv-link" onClick={() => go('swap')}>
        get a live quote →
      </button>
    </div>
  )
}
