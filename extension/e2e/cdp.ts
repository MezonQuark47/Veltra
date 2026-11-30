// A small Chrome DevTools Protocol client for the browser tests: start a
// Chromium-based browser with the built extension in a throwaway profile,
// find pages, click buttons by their text, type into React inputs, take
// screenshots. Uses Node's built-in WebSocket and fetch; no dependencies.

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface Target {
  id: string
  type: string
  url: string
  webSocketDebuggerUrl: string
}

// Google Chrome 137+ ignores --load-extension; Edge and Chrome for Testing do not.
const CANDIDATES = [
  process.env.BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/microsoft-edge',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter((p): p is string => !!p)

export class Browser {
  readonly port: number
  readonly extensionId: string
  private proc: ChildProcess
  private profile: string

  private constructor(port: number, proc: ChildProcess, profile: string, extensionId: string) {
    this.port = port
    this.proc = proc
    this.profile = profile
    this.extensionId = extensionId
  }

  static async launch(extensionDir: string, port = 9333): Promise<Browser> {
    const exe = CANDIDATES.find((p) => existsSync(p))
    if (!exe) throw new Error('No browser that can load an unpacked extension was found; set BROWSER to Edge or Chrome for Testing')
    const profile = mkdtempSync(join(tmpdir(), 'veltra-wallet-e2e-'))
    const flags = [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', `--load-extension=${extensionDir}`, '--window-position=0,0', '--window-size=1280,860', 'about:blank']
    // On Windows a browser started straight from a hidden console inherits its
    // hidden window state: every window then counts as hidden and the wallet
    // (rightly) never arms its buttons. Start it through the shell instead.
    const proc =
      process.platform === 'win32'
        ? spawn('powershell.exe', ['-NoProfile', '-Command', `Start-Process -FilePath '${exe}' -ArgumentList @(${flags.map((f) => `'"${f.replace(/'/g, "''")}"'`).join(',')})`], { stdio: 'ignore' })
        : spawn(exe, flags, { stdio: 'ignore' })
    const list = async (): Promise<Target[]> => (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Promise<Target[]>
    const end = Date.now() + 20_000
    while (Date.now() < end) {
      try {
        // the wallet opens its welcome page on install
        const t = (await list()).find((x) => x.url.startsWith('chrome-extension://') && x.url.includes('/popup.html'))
        if (t) return new Browser(port, proc, profile, new URL(t.url).host)
      } catch {
        /* not listening yet */
      }
      await sleep(300)
    }
    proc.kill()
    throw new Error(`${exe} did not load the extension (Google Chrome 137+ refuses --load-extension; use Edge or Chrome for Testing)`)
  }

  /** Lets this process exit while the browser stays open (--keep). */
  detach() {
    this.proc.unref()
  }

  async targets(): Promise<Target[]> {
    return (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json() as Promise<Target[]>
  }

  async wait(pred: (t: Target) => boolean, timeout = 20_000): Promise<Target> {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const t = (await this.targets()).find(pred)
      if (t) return t
      await sleep(250)
    }
    throw new Error('timed out waiting for a browser page')
  }

  async open(url: string): Promise<Page> {
    const t = (await (await fetch(`http://127.0.0.1:${this.port}/json/new?${url}`, { method: 'PUT' })).json()) as Target
    return Page.attach(t)
  }

  async close() {
    try {
      const v = (await (await fetch(`http://127.0.0.1:${this.port}/json/version`)).json()) as { webSocketDebuggerUrl: string }
      const ws = new WebSocket(v.webSocketDebuggerUrl)
      await new Promise((r) => (ws.onopen = r))
      ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
      await sleep(1500)
    } catch {
      this.proc.kill()
    }
    rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
}

export class Page {
  private ws: WebSocket
  private next = 0
  private pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>()
  readonly target: Target

  private constructor(ws: WebSocket, target: Target) {
    this.ws = ws
    this.target = target
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string } }
      const p = m.id ? this.pending.get(m.id) : undefined
      if (!p) return
      this.pending.delete(m.id!)
      if (m.error) p.rej(new Error(m.error.message))
      else p.res(m.result)
    }
  }

  static async attach(target: Target): Promise<Page> {
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)))
    const p = new Page(ws, target)
    await p.send('Page.enable').catch(() => {})
    await p.send('Runtime.enable')
    return p
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.next
    return new Promise<T>((res, rej) => {
      this.pending.set(id, { res: res as (v: unknown) => void, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }

  async size(width: number, height: number) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  }

  async shot(dir: string, name: string) {
    mkdirSync(dir, { recursive: true })
    const r = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(dir, `${name}.png`), Buffer.from(r.data, 'base64'))
  }

  /** Clicks the first enabled button whose text contains `text` (any case), waiting for it. */
  async click(text: string, timeout = 20_000) {
    const end = Date.now() + timeout
    const needle = JSON.stringify(text.toLowerCase())
    while (Date.now() < end) {
      const done = await this.eval<boolean>(
        `(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim().toLowerCase().includes(${needle}) && !x.disabled); if (b) { b.click(); return true } return false })()`,
      )
      if (done) return
      await sleep(250)
    }
    throw new Error(`no enabled button "${text}" on ${this.target.url}`)
  }

  async waitText(text: string, timeout = 30_000) {
    const end = Date.now() + timeout
    const needle = JSON.stringify(text.toLowerCase())
    while (Date.now() < end) {
      // innerText puts line breaks between elements; compare with spaces only
      if (await this.eval<boolean>(`document.body.innerText.replace(/\\s+/g, ' ').toLowerCase().includes(${needle})`)) return
      await sleep(300)
    }
    throw new Error(`"${text}" did not appear on ${this.target.url}`)
  }

  text(): Promise<string> {
    return this.eval<string>('document.body.innerText')
  }

  /** Sets the value of the n-th input or textarea the way React notices. */
  async type(index: number, value: string, selector = 'input, textarea') {
    await this.eval(
      `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })) })()`,
    )
  }

  close() {
    this.ws.close()
  }
}
