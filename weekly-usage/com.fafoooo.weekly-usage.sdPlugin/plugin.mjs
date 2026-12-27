// Stream Deck entry file.
// Usage key: snapshot file written by the claude-hud status line, and `codex app-server`.
// Sessions key and its answer page: the terminals of Herdr. Nothing here touches a login token.
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { herdr } from './herdr.mjs'
import { overview, pageImage, readMenu, sessionsImage } from './sessions.mjs'
import { claudeReading, codexReading, keyImage, newest } from './usage.mjs'

const USAGE = 'com.fafoooo.weekly-usage.key'
const SESSIONS = 'com.fafoooo.weekly-usage.sessions'
const PAGE = 'com.fafoooo.weekly-usage.page'
const MINI = 1 // device type the bundled answer page is made for

const SNAPSHOT = join(homedir(), '.claude/plugins/claude-hud/usage.json')
// The Stream Deck app starts plugins with a bare PATH.
const PATH = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':')
const env = { ...process.env, PATH }
const CLAUDE_EVERY_MS = 1000 // often enough to see the write of every open session
const CODEX_EVERY_MS = 5 * 60_000
const CODEX_TIMEOUT_MS = 20_000
const SESSIONS_EVERY_MS = 1000
const FRAME_MS = 125
const REDRAW_MS = 3000 // time a session gets to show its next screen after an answer
const SETTLE_MS = 400 // a press this soon after the keys changed was meant for the old ones

const argument = name => process.argv[process.argv.indexOf(name) + 1]
const devices = new Map(JSON.parse(argument('-info')).devices.map(({ id, type }) => [id, type]))
const keys = new Map() // context -> { action, device, slot, image it shows }
const visible = action => [...keys.values()].some(key => key.action === action)

const socket = new WebSocket(`ws://127.0.0.1:${argument('-port')}`)
const send = message => socket.send(JSON.stringify(message))
socket.onopen = () => send({ event: argument('-registerEvent'), uuid: argument('-pluginUUID') })
socket.onclose = () => process.exit()
socket.onmessage = ({ data }) => {
  const { event, action, context, device, deviceInfo, payload } = JSON.parse(data)
  if (event === 'deviceDidConnect') devices.set(device, deviceInfo.type)
  if (event === 'willDisappear') keys.delete(context)
  if (event === 'willAppear') {
    const { column, row } = payload.coordinates ?? {}
    keys.set(context, { action, device, slot: row * 3 + column })
    if (action === PAGE && ask) ask.since = Date.now()
  }
  if (event !== 'willAppear' && event !== 'keyDown') return
  if (action === USAGE) {
    drawUsage()
    refreshClaude()
    refreshCodex()
  } else {
    if (event === 'keyDown' && action === SESSIONS) openPage(device)
    if (event === 'keyDown' && action === PAGE) pressPage(keys.get(context)?.slot, device)
    drawSessions()
    refreshSessions()
  }
}
setInterval(refreshClaude, CLAUDE_EVERY_MS)
setInterval(refreshCodex, CODEX_EVERY_MS)
setInterval(refreshSessions, SESSIONS_EVERY_MS)
setInterval(() => {
  frame++
  drawSessions()
}, FRAME_MS)

function draw(action, svg) {
  for (const [context, key] of keys) {
    if (key.action !== action) continue
    const image = `data:image/svg+xml,${encodeURIComponent(svg(key.slot))}`
    if (key.image === image) continue
    send({ event: 'setImage', context, payload: { image, target: 0 } })
    key.image = image
  }
}

// --- Sessions key and answer page --------------------------------------------------------------

let view // overview() of the last look at Herdr, null while it cannot be reached
let ask = null // session on the answer page: { session, menu, since }
let frame = 0
let looking = false
let answering = false

function drawSessions() {
  if (view === undefined) return
  draw(SESSIONS, () => sessionsImage(view, frame))
  draw(PAGE, slot => pageImage(slot, answering ? null : ask, view ? view.asking.length - 1 : 0))
}

async function refreshSessions() {
  if (looking || answering || !(visible(SESSIONS) || visible(PAGE))) return
  looking = true
  try {
    view = await look()
    const session = view.asking.find(({ address }) => address === ask?.session.address) ?? view.asking[0]
    const next = session && { session, menu: await menuOf(session) }
    ask = next ? { ...next, since: isSame(next, ask) ? ask.since : Date.now() } : null
  } catch (error) {
    console.error('Herdr:', error.message)
    view = ask = null
  }
  looking = false
  drawSessions()
  if (!view || ask) return
  const pages = [...keys.values()].filter(key => key.action === PAGE)
  for (const device of new Set(pages.map(key => key.device))) closePage(device)
}

const look = async () => overview((await herdr('terminal.list', {}, env)).terminals)
const menuOf = async ({ address, status }) =>
  readMenu((await herdr('terminal.read', { terminal: address }, env)).text, status)

// The status counts as well: two approvals in a row can have the same options for different commands.
const isSame = (a, b) => isDeepStrictEqual(identity(a), identity(b))
const identity = ask => ask && [ask.session.address, ask.session.status, ask.session.status_ms, ask.menu]

function openPage(device) {
  if (ask && devices.get(device) === MINI) switchTo(device, { profile: 'answers' })
  else openHerdr()
}

const closePage = device => switchTo(device, {})
const switchTo = (device, payload) =>
  send({ event: 'switchToProfile', context: argument('-pluginUUID'), device, payload })

const openHerdr = () => spawn('open', ['-b', 'dev.herdr.app'], { stdio: 'ignore' }).on('error', console.error)

function pressPage(slot, device) {
  if (slot === 5) return closePage(device)
  const { menu } = ask ?? {}
  if (slot === 4 && !menu?.submit) return openHerdr()
  const presses = slot === 4 ? menu.submit : menu?.options[slot]?.keys
  if (presses && !answering && Date.now() - ask.since > SETTLE_MS) answer(ask, presses)
}

async function stillAsks(shown) {
  const session = (await look()).asking.find(({ address }) => address === shown.session.address)
  return Boolean(session) && isSame({ session, menu: await menuOf(session) }, shown)
}

// Presses the keys only if the session still asks what was on the deck.
async function answer(shown, presses) {
  answering = true
  drawSessions()
  try {
    if (await stillAsks(shown)) {
      await herdr('terminal.keys', { terminal: shown.session.address, keys: presses }, env)
      const end = Date.now() + REDRAW_MS
      while (Date.now() < end && await stillAsks(shown)) await sleep(100)
    }
  } catch (error) {
    console.error('Answer:', error.message)
  }
  ask = null
  answering = false
  refreshSessions()
}

// --- Usage key ---------------------------------------------------------------------------------

const usage = { claude: null, codex: null }
const drawUsage = () => draw(USAGE, () => keyImage(usage, Date.now()))

async function refreshClaude() {
  if (!visible(USAGE)) return
  try {
    usage.claude = newest(usage.claude, claudeReading(JSON.parse(await readFile(SNAPSHOT, 'utf8'))))
  } catch (error) {
    console.error('Claude snapshot:', error.message)
  }
  drawUsage()
}

let codexRunning = false
async function refreshCodex() {
  if (!visible(USAGE) || codexRunning) return
  codexRunning = true
  try {
    usage.codex = codexReading(await readCodexLimits(), Date.now()) ?? usage.codex
  } catch (error) {
    console.error('Codex limits:', error.message)
  }
  codexRunning = false
  drawUsage()
}

function readCodexLimits() {
  return new Promise((resolve, reject) => {
    const codex = spawn('codex', ['app-server'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: CODEX_TIMEOUT_MS,
      env,
    })
    const request = message => codex.stdin.write(`${JSON.stringify(message)}\n`)
    const answer = ({ id, result, error }) => {
      if (id === 1) {
        request({ method: 'initialized' })
        request({ id: 2, method: 'account/rateLimits/read' })
      }
      if (id === 2) {
        if (error) reject(new Error(error.message))
        else resolve(result)
        codex.kill()
      }
    }
    let buffer = ''
    codex.on('error', reject)
    codex.on('close', () => reject(new Error('codex app-server ended without an answer')))
    codex.stdin.on('error', reject)
    codex.stdout.on('data', chunk => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()
      try {
        for (const line of lines) answer(JSON.parse(line))
      } catch (error) {
        reject(error)
        codex.kill()
      }
    })
    request({ id: 1, method: 'initialize', params: { clientInfo: { name: 'streamdeck-usage', version: '1.0.0' } } })
  })
}
