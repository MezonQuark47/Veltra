// The built extension in a real browser, against a running LocalNet.
//
//   npm run build && npm run e2e:browser             wallet + the CIP-0103 protocol
//   npm run e2e:browser -- --site http://localhost:5173
//                                                    also the Veltra site: connect from its
//                                                    own dialog, fund, add liquidity, swap
//   npm run e2e:browser -- --keep                    leave the browser open afterwards
//
// It starts Edge (or $BROWSER) with a throwaway profile and the unpacked
// extension, so the user's own browser is never touched. Google Chrome 137+
// refuses to load unpacked extensions from the command line.
//
// Needs: LocalNet up (scripts/localnet.ps1 up). For --site also the operator
// (node operator/index.ts) and the site in LocalNet mode (npm run dev:localnet).
// Screenshots go to extension/e2e/shots/ (ignored by git).

import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { Scan } from '../../shared/amulet.ts'
import { Browser, Page, sleep } from './cdp.ts'

const args = process.argv.slice(2)
const SITE = args.includes('--site') ? args[args.indexOf('--site') + 1] : undefined
const KEEP = args.includes('--keep')
const EXT = fileURLToPath(new URL('../dist', import.meta.url))
const SHOTS = fileURLToPath(new URL('./shots', import.meta.url))
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const PASS = 'Veltra-E2E-Passphrase-42!'

let failures = 0
const check = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) failures++
  console.log(`  ${ok ? '✓' : '✗'} ${what}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 160)}`}`)
}
const step = (s: string) => console.log(`\n▸ ${s}`)

const browser = await Browser.launch(EXT)
const handled = new Set<string>()
// a plain local page for the protocol checks (content scripts run on http://localhost)
const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>e2e</title><p>test site</p>'))

/** Answers the next approval window the wallet opens. */
async function approval(shot: string, button: 'Connect' | 'Sign' | 'Reject'): Promise<string> {
  const t = await browser.wait((x) => x.url.includes('#/approve/') && !handled.has(x.id), 30_000)
  handled.add(t.id)
  const w = await Page.attach(t)
  // a window behind another one counts as hidden, and the wallet keeps its
  // buttons off until it is really in front of the user: put the approval
  // window beside the main one, where nothing covers it
  try {
    const { windowId } = await w.send<{ windowId: number }>('Browser.getWindowForTarget', { targetId: t.id })
    await w.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
    await w.send('Browser.setWindowBounds', { windowId, bounds: { left: 1300, top: 0, width: 400, height: 700 } })
  } catch {
    /* not every browser allows it; bringToFront below still helps */
  }
  await w.send('Page.bringToFront')
  await sleep(1200) // the buttons arm 0.9 s after the window is visible
  const text = await w.text()
  await w.shot(SHOTS, shot)
  try {
    await w.click(button)
  } catch (e) {
    throw new Error(`${(e as Error).message} (window ${await w.eval<string>('document.visibilityState')})`)
  }
  w.close()
  return text
}

try {
  // ------------------------------------------------------------ the wallet
  step(`wallet ${browser.extensionId}`)
  const welcome = await Page.attach(await browser.wait((x) => x.url.includes(`${browser.extensionId}/popup.html`)))
  await welcome.size(380, 660)
  await welcome.click('Create a new wallet')
  await welcome.click('Show my recovery phrase')
  await welcome.click('Reveal')
  const words = await welcome.eval<string[]>(`[...document.querySelectorAll('.words span')].map(s => s.lastChild.textContent)`)
  check(words.length === 24, 'a 24-word recovery phrase')
  await welcome.click('I wrote it down')
  const asked = await welcome.eval<number[]>(`[...document.querySelectorAll('.field label')].map(l => Number(l.textContent.match(/\\d+/)[0]))`)
  for (const [i, n] of asked.entries()) await welcome.type(i, words[n - 1])
  await welcome.click('Continue')
  await welcome.type(0, PASS)
  await welcome.type(1, PASS)
  await welcome.click('Create wallet')
  await welcome.click('Join LocalNet', 60_000)
  await welcome.waitText('Your party on LocalNet', 120_000)
  const party = await welcome.eval<string>(`document.querySelector('.party').title`)
  check(party.includes('::1220'), 'joined LocalNet as its own party', party)
  await welcome.shot(SHOTS, '01-wallet-home')

  // ------------------------------------------------------------ the protocol, as a site sees it
  step('a site, over CIP-0103')
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const site = await browser.open(`http://localhost:${port}/`)
  await sleep(1500)
  await site.eval(`window.__rpc = (method, params) => new Promise((res) => {
    const id = crypto.randomUUID()
    const on = (e) => { const d = e.data; if (d?.type === 'SPLICE_WALLET_RESPONSE' && d.response?.id === id) { removeEventListener('message', on); res(d.response.error ? { error: d.response.error } : { result: d.response.result }) } }
    addEventListener('message', on)
    postMessage({ type: 'SPLICE_WALLET_REQUEST', target: 'veltra-wallet', request: { jsonrpc: '2.0', id, method, params } }, '*')
  }), true`)
  type Reply = { result?: unknown; error?: { code: number; message: string } }
  const rpc = (method: string, params?: unknown) => site.eval<Reply>(`window.__rpc(${JSON.stringify(method)}, ${JSON.stringify(params ?? null)})`)

  const announced = await site.eval<string[]>(
    `new Promise(r => { const f = []; addEventListener('canton:announceProvider', e => f.push(e.detail.name)); dispatchEvent(new CustomEvent('canton:requestProvider', { detail: {} })); setTimeout(() => r(f), 300) })`,
  )
  check(announced.includes('Veltra Wallet'), 'announces itself to dApps', announced)
  check((await rpc('listAccounts')).error?.code === 4100, 'refuses accounts before connecting')

  const connecting = rpc('connect')
  const connectText = await approval('02-approve-connect', 'Connect')
  check(connectText.includes(`localhost:${port}`), 'the approval names the site')
  check(!!((await connecting).result as { isConnected?: boolean })?.isConnected, 'connects after approval')
  const accounts = (await rpc('listAccounts')).result as Array<{ partyId: string }>
  check(accounts?.[0]?.partyId === party, 'lists exactly its party')

  check(!!(await rpc('ledgerApi', { requestMethod: 'get', resource: '/v2/state/ledger-end' })).result, 'reads the ledger end')
  check((await rpc('ledgerApi', { requestMethod: 'get', resource: '/v2/parties' })).error?.code === -32602, 'refuses admin reads')
  check(
    (await rpc('ledgerApi', { requestMethod: 'post', resource: '/v2/state/active-contracts', body: { eventFormat: { filtersByParty: { 'someone::1220aa': {} } } } })).error?.code === -32602,
    "refuses reading another party's contracts",
  )
  check(
    (await rpc('prepareExecuteAndWait', { commands: [{ ExerciseCommand: { templateId: 'x', contractId: 'y', choice: 'z', choiceArgument: {} } }], actAs: ['someone::1220aa'] })).error?.code === -32602,
    'refuses acting as another party',
  )

  const scan = new Scan(process.env.SCAN_URL ?? 'http://scan.localhost:4000')
  const [rules, round] = await Promise.all([scan.amuletRules(), scan.openRound()])
  const tapping = rpc('prepareExecuteAndWait', {
    commandId: `veltra-e2e-browser-tap-${Date.now()}`,
    commands: [{ ExerciseCommand: { templateId: rules.contract.template_id, contractId: rules.contract.contract_id, choice: 'AmuletRules_DevNet_Tap', choiceArgument: { receiver: party, amount: '10.0000000000', openRound: round.contract.contract_id } } }],
    disclosedContracts: [rules.disclosed, round.disclosed],
  })
  const txText = await approval('03-approve-transaction', 'Sign')
  check(/hash recomputed/i.test(txText) && /AmuletRules_DevNet_Tap/.test(txText), 'the approval shows the verified, decoded transaction')
  check(((await tapping).result as { tx?: { status?: string } })?.tx?.status === 'executed', 'a signed transaction executes on the ledger')

  const signing = rpc('signMessage', { message: 'Sign in\nNonce: e2e' })
  await approval('04-approve-message', 'Sign')
  check(typeof ((await signing).result as { signature?: string })?.signature === 'string', 'signs a message')
  const rejecting = rpc('signMessage', { message: 'rejected' })
  await approval('05-reject', 'Reject')
  check((await rejecting).error?.code === 4001, 'a rejection reaches the site as 4001')
  check((await rpc('signMessage', { message: 'pay 10‮01' })).error?.code === -32602, 'refuses messages with hidden characters')
  site.close()

  // ------------------------------------------------------------ the Veltra site
  if (SITE) await veltraSite(SITE, party)
} catch (e) {
  failures++
  console.log(`\n  ✗ ${(e as Error).message}`)
} finally {
  server.close()
  if (KEEP) {
    console.log(`\nbrowser left open on DevTools port ${browser.port}`)
    browser.detach()
  } else await browser.close()
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
// open DevTools sockets would keep the process alive
process.exit(failures ? 1 : 0)

// ------------------------------------------------------------ Veltra site flow

async function veltraSite(url: string, party: string) {
  step(`the Veltra site at ${url} (LocalNet)`)
  const site = await browser.open(`${url.replace(/\/$/, '')}/#swap`)
  await site.send('Page.bringToFront')
  await sleep(3500)
  const go = async (hash: string) => {
    await site.eval(`location.hash = ${JSON.stringify(hash)}; true`)
    await site.send('Page.bringToFront')
    await sleep(3000)
  }
  const text = async () => (await site.text()).replace(/\s+/g, ' ')
  const num = (s: string | undefined) => (s ? Number(s.replace(/,/g, '')) : NaN)
  try {
    await siteFlow()
  } catch (e) {
    await site.shot(SHOTS, '19-site-failure').catch(() => {})
    console.log(`  page at failure: ${(await text().catch(() => '')).slice(0, 700)}`)
    throw e
  } finally {
    site.close()
  }

  async function siteFlow() {

  // connect from the site's own dialog
  await site.click('Connect wallet')
  await site.click('Veltra Wallet')
  await approval('10-site-connect', 'Connect')
  await site.send('Page.bringToFront')
  await site.waitText(`${party.split('::')[1].slice(-4)}`, 20_000)
  check(true, "connected from the site's own wallet dialog")
  await site.shot(SHOTS, '11-site-connected')

  // test funds arrive as transfer offers the wallet accepts
  const fund = spawnSync(process.execPath, ['operator/fund.ts', party, '--usd', '1000', '--cc', '500'], { cwd: ROOT, env: { ...process.env, VELTRA_NETWORK: 'localnet' }, encoding: 'utf8' })
  check(fund.status === 0, 'test funds offered (operator/fund.ts)', fund.status === 0 ? undefined : fund.stderr.slice(-200))
  await go('#portfolio')
  for (let n = 1; n <= 2; n++) {
    await site.click('Accept', 30_000)
    await approval(`12-accept-${n}`, 'Sign')
    await site.send('Page.bringToFront')
    await sleep(4000)
  }
  await site.waitText('1,000.0000 TestUSD', 30_000)
  check(true, 'accepted both offers with the wallet')

  // the pool's price, so a deposit stays within its ratio tolerance
  await go('#swap')
  const before = await text()
  const price = num(before.match(/1 CC ([\d.,]+) TestUSD/)?.[1])
  const ccIn = 200
  const usdIn = (price > 0 ? ccIn * price : ccIn / 2).toFixed(4)

  // liquidity, locked in the wallet's own account
  await go('#liquidity')
  const share = async () => num((await text()).match(/Your share of the pool ([\d.,]+) %/)?.[1])
  const shareBefore = await share()
  await site.type(0, String(ccIn), 'input')
  // an empty pool asks for both amounts; a funded one matches the second to its price
  if ((await site.eval<number>(`document.querySelectorAll('input').length`)) > 1) await site.type(1, usdIn, 'input')
  await site.click('1 hour')
  await site.click('Lock & provide')
  const depositText = await approval('13-deposit', 'Sign')
  check(/OrderDesk_Deposit/.test(depositText), 'the deposit approval shows OrderDesk_Deposit')
  await site.send('Page.bringToFront')
  let shareAfter = shareBefore
  for (let i = 0; i < 40 && !(shareAfter > (shareBefore || 0)); i++) {
    await sleep(1500)
    shareAfter = await share()
  }
  check(shareAfter > (shareBefore || 0), 'liquidity added from the wallet', `pool share ${shareBefore}% → ${shareAfter}%`)

  // a swap against the pool
  await go('#swap')
  const usdBefore = num((await text()).match(/You receive Balance ([\d.,]+)/)?.[1])
  await site.type(0, '10', 'input')
  await sleep(1200)
  await site.click('Swap ·')
  const swapText = await approval('14-swap', 'Sign')
  check(/OrderDesk_Swap/.test(swapText), 'the swap approval shows the order')
  await site.send('Page.bringToFront')
  let usdAfter = usdBefore
  for (let i = 0; i < 40 && !(usdAfter > usdBefore); i++) {
    await sleep(1500)
    usdAfter = num((await text()).match(/You receive Balance ([\d.,]+)/)?.[1])
  }
  check(usdAfter > usdBefore, 'the swap settled and TestUSD arrived', `${usdBefore} → ${usdAfter}`)
  await site.shot(SHOTS, '15-site-after-swap')
  }
}
