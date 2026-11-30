// An offscreen document, created by the service worker only to overwrite
// the clipboard after the recovery phrase was copied (a service worker has
// no clipboard of its own). It answers nothing else and is closed right after.

chrome.runtime.onMessage.addListener((msg: unknown, sender, reply: (ok: boolean) => void) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg !== 'object' || (msg as { target?: unknown }).target !== 'offscreen') return false
  if ((msg as { op?: unknown }).op !== 'clear-clipboard') return false
  const area = document.createElement('textarea')
  area.value = ' '
  document.body.append(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  reply(ok)
  return false
})
