// Stream Deck entry file.
// Usage key: snapshot file written by the claude-hud status line, and `codex app-server`.
// Sessions, Team and Neue Session share the bundled profile.
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual, promisify } from 'node:util'
import { herdr } from './herdr.mjs'
import { recentProjects } from './projects.mjs'
import { justFinished, overview, pageImage, readMenu, sessionsImage } from './sessions.mjs'
import { projectsImage, startImage } from './start.mjs'
import { listImage, listPage, pageOf, readTexts, roster, teamImage, TEXTS, textsImage, textsPage } from './team.mjs'
import { claudeReading, codexReading, keyImage, newest } from './usage.mjs'

const USAGE = 'com.fafoooo.weekly-usage.key'
const SESSIONS = 'com.fafoooo.weekly-usage.sessions'
const TEAM = 'com.fafoooo.weekly-usage.team'
const START = 'com.fafoooo.weekly-usage.start'
const PAGE = 'com.fafoooo.weekly-usage.page'
const MINI = 1 // device type the bundled answer page is made for

const SNAPSHOT = join(homedir(), '.claude/plugins/claude-hud/usage.json')
// The Stream Deck app starts plugins with a bare PATH.
const PATH = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':')
// An app that was started from a terminal of Herdr passes the identity of that terminal on, and `hc` would sign the texts with it.
const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, HC_SCOPE, ...inherited } = process.env
const env = { ...inherited, PATH }
const run = promisify(execFile)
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
  if (event === 'willDisappear') {
    keys.delete(context)
    if (action === PAGE && page.list?.device === device
      && ![...keys.values()].some(key => key.action === PAGE && key.device === device)) page = { kind: 'answer' }
  }
  if (event === 'willAppear') {
    const { column, row } = payload.coordinates ?? {}
    keys.set(context, { action, device, slot: row * 3 + column })
    if (action === PAGE) {
      if (page.list) page.since = Date.now()
      else if (ask) ask.since = Date.now()
    }
    if (action === TEAM && !payload.settings?.texts?.trim()) {
      send({ event: 'setSettings', context, payload: { texts: TEXTS } })
    }
  }
  if (event !== 'willAppear' && event !== 'keyDown') return
  if (action === USAGE) {
    drawUsage()
    refreshClaude()
    refreshCodex()
  } else {
    if (event === 'keyDown' && action === SESSIONS) openPage(device)
    if (event === 'keyDown' && action === TEAM) openTeam(context, device, payload.settings?.texts)
    if (event === 'keyDown' && action === START) openProjects(context, device)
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
  drawSessionKey()
  if (frame % 2 === 0) drawPages()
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

// --- Sessions and Team -------------------------------------------------------------------------

let terminals
let view
let crew
const worn = new Map()
const sending = new Map() // address -> the send under way, also after its page is left
let ask = null // The question selected by the Sessions key.
let page = { kind: 'answer' }
let starting = null
let frame = 0
let looking
let answering = false

function drawSessions() {
  drawSessionKey()
  drawPages()
}

function drawSessionKey() {
  if (view === undefined) return
  const cheer = view && justFinished(terminals, Date.now())
  draw(SESSIONS, () => sessionsImage(view, frame, cheer))
}

function drawPages() {
  const step = Math.floor(frame / 2)
  draw(START, () => startImage(step))
  if (view !== undefined) draw(TEAM, () => teamImage(crew, step))
  if (page.kind === 'projects') {
    const contents = pageOf(page.list.projects, page.list.index)
    draw(PAGE, slot => projectsImage(slot, contents, starting, step))
    return
  }
  if (view === undefined) return
  if (page.kind === 'list') {
    const contents = listPage(crew, page.list.index)
    const places = contents.items.map(({ address }) => address).join()
    if (places !== page.places) Object.assign(page, { places, since: Date.now() })
    draw(PAGE, slot => listImage(slot, contents, step))
  } else if (page.kind === 'texts') {
    const member = memberOf(page)
    const { contents, sent } = page
    draw(PAGE, slot => textsImage(slot, contents, { member, armed: armedEntry(page), sent }, step))
  } else {
    const shown = page.list ? page.ask : ask
    draw(PAGE, slot => pageImage(slot, answering ? null : shown, view ? view.asking.length - 1 : 0))
  }
}

function refreshSessions() {
  if (answering || !(visible(SESSIONS) || visible(TEAM) || visible(PAGE))) return
  looking ??= pollSessions().finally(() => { looking = null })
  return looking
}

async function pollSessions() {
  try {
    terminals = await listTerminals()
    view = overview(terminals)
    crew = roster(terminals, worn)
    if (page.kind === 'texts' && !memberOf(page)) showList(page.list)
    if (page.kind === 'answer') await refreshAsk(page)
  } catch (error) {
    console.error('Herdr:', error.message)
    view = crew = ask = null
    if (page.list && page.kind !== 'projects') closePage(page.list.device)
  }
  drawSessions()
  if (!view || ask || page.list) return
  const pages = [...keys.values()].filter(key => key.action === PAGE)
  for (const device of new Set(pages.map(key => key.device))) closePage(device)
}

async function refreshAsk(current) {
  const previous = current.list ? current.ask : ask
  const address = current.list ? current.address : previous?.session.address
  const selected = view.asking.find(session => session.address === address)
  const session = current.list ? selected : selected ?? view.asking[0]
  if (current.list && !session) return showList(current.list)
  let menu = null
  if (session) {
    try {
      menu = await menuOf(session)
    } catch (error) {
      if (!current.list) throw error
      console.error('Herdr:', error.message)
    }
  }
  if (current !== page) return
  const next = session && { session, menu }
  const shown = next ? { ...next, since: isSame(next, previous) ? previous.since : Date.now() } : null
  if (current.list) current.ask = shown
  else ask = shown
}

const listTerminals = async () => (await herdr('terminal.list', {}, env)).terminals
const menuOf = async ({ address, status }) =>
  readMenu((await herdr('terminal.read', { terminal: address }, env)).text, status)

// The status counts as well: two approvals in a row can have the same options for different commands.
const isSame = (a, b) => isDeepStrictEqual(identity(a), identity(b))
const identity = ask => ask && [ask.session.address, ask.session.status, ask.session.status_ms, ask.menu]

function openPage(device) {
  if (ask && devices.get(device) === MINI) {
    if (page.list) page = { kind: 'answer' }
    switchTo(device, { profile: 'answers' })
  } else openHerdr()
}

async function openTeam(context, device, texts) {
  if (devices.get(device) !== MINI) return openHerdr()
  await refreshSessions()
  if (!keys.has(context)) return // the profile has changed meanwhile
  if (!crew?.length) return openHerdr()
  showList({ device, texts: readTexts(texts) })
  switchTo(device, { profile: 'answers' })
}

async function openProjects(context, device) {
  if (devices.get(device) !== MINI) return openHerdr()
  const projects = await recentProjects(homedir())
  if (!keys.has(context)) return
  if (!projects.length) return openHerdr()
  const active = projects.findIndex(project => project.folder === starting?.project.folder)
  const index = Math.floor(Math.max(0, active) / 3)
  page = { kind: 'projects', list: { device, projects, index }, since: Date.now() }
  switchTo(device, { profile: 'answers' })
}

function closePage(device) {
  if (page.list?.device === device) page = { kind: 'answer' }
  // The old contexts are still registered until Stream Deck reports the profile change.
  for (const [context, key] of keys) {
    if (key.action === PAGE && key.device === device) keys.delete(context)
  }
  switchTo(device, {})
}

const switchTo = (device, payload) =>
  send({ event: 'switchToProfile', context: argument('-pluginUUID'), device, payload })

const openHerdr = () => spawn('open', ['-b', 'dev.herdr.app'], { stdio: 'ignore' }).on('error', console.error)

function pressPage(slot, device) {
  if (slot === 5) {
    if (page.list && page.kind !== 'list' && page.kind !== 'projects') return showList(page.list, page.list.index)
    return closePage(device)
  }
  if (page.kind === 'projects') return pressProject(slot)
  if (page.kind === 'list') return pressList(slot)
  if (page.kind === 'texts') return pressTexts(slot)
  if (page.list && settling(page)) return
  const shown = page.list ? page.ask : ask
  const { menu } = shown ?? {}
  if (slot === 4 && !menu?.submit) return openHerdr()
  const presses = slot === 4 ? menu.submit : menu?.options[slot]?.keys
  if (presses && !answering && !settling(shown)) answer(shown, presses)
}

const settling = ({ since }) => Date.now() - since <= SETTLE_MS
const memberOf = ({ address }) => crew.find(member => member.address === address)
const showList = (list, index = 0) => { page = { kind: 'list', list: { ...list, index }, since: Date.now() } }
const arrow = (slot, pages) => pages > 1 && (slot === 3 || slot === 4)

function pressProject(slot) {
  const { list } = page
  const { items, page: index, pages } = pageOf(list.projects, list.index)
  if (arrow(slot, pages)) {
    list.index = index + (slot === 3 ? -1 : 1)
    page.since = Date.now()
    return
  }
  const project = items[slot]
  if (project && !starting && !settling(page)) startProject(page, project)
}

const herdrApp = args => run('herdr-app', args, { env, timeout: 20_000 })

async function listSpaces() {
  let end
  while (true) {
    try {
      const { stdout } = await herdrApp(['ls'])
      return JSON.parse(stdout).spaces
    } catch (error) {
      if (error.code !== 2) throw error
      if (end === undefined) {
        openHerdr()
        end = Date.now() + 15_000
      }
      await sleep(500)
      if (Date.now() >= end) throw error
    }
  }
}

async function startProject(current, project) {
  starting = { project, state: 'busy' }
  let ok = false
  try {
    const { name, folder } = project
    const spaces = await listSpaces()
    const space = spaces.find(space => !space.machine && space.name === name)
    const target = space ? { space: space.id } : { name }
    await herdrApp(['do', space ? 'tab.new' : 'space.new', JSON.stringify({ ...target, folder, argv: ['claude'] })])
    openHerdr()
    ok = true
  } catch (error) {
    console.error('Start:', error)
  }
  starting.state = ok ? 'ok' : 'failed'
  if (page === current) drawPages()
  await sleep(ok ? 1000 : 2000)
  starting = null
  if (page !== current) return
  if (ok) closePage(current.list.device)
  else drawPages()
}

function pressList(slot) {
  const { list } = page
  const { items, page: index, pages } = listPage(crew, list.index)
  if (arrow(slot, pages)) {
    list.index = (index + (slot === 3 ? -1 : 1) + pages) % pages
    return
  }
  const member = items[slot]
  if (!member || settling(page)) return
  const { address, mood, session } = member
  if (session.status.kind === 'auth') return openHerdr()
  const since = Date.now()
  const sent = sending.get(address) ?? null
  // Opens on the page of the text that is under way; -1 is the last page, where Stopp is.
  const first = sent ? Math.floor(list.texts.findIndex(({ text }) => text === sent.entry.text) / 3) : 0
  page = mood === 'asking'
    ? { kind: 'answer', list, address, since, ask: null }
    : { kind: 'texts', list, address, since, contents: textsPage(list.texts, first), armed: null, sent }
}

const armedEntry = ({ armed }) => armed && Date.now() < armed.until ? armed.entry : null

function pressTexts(slot) {
  const { items, page: index, pages } = page.contents
  const armed = armedEntry(page)
  page.armed = null
  if (arrow(slot, pages)) {
    page.contents = textsPage(page.list.texts, index + (slot === 3 ? -1 : 1))
    page.since = Date.now()
    return
  }
  const entry = items[slot]
  if (!entry || page.sent || (entry !== armed && settling(page))) return
  if (entry.stop && memberOf(page).mood !== 'working') return
  if (entry.confirm && entry !== armed) page.armed = { entry, until: Date.now() + 3000 }
  else sendEntry(page, entry)
}

async function sendEntry(current, entry) {
  const { address } = current
  const sent = { entry, state: 'busy' }
  current.sent = sent
  sending.set(address, sent)
  const args = entry.stop ? ['interrupt', address, '--timeout', '4', '--json'] : ['send', address, '--', entry.text]
  const ok = await run('hc', args, { env, timeout: 70_000 }).then(
    ({ stdout }) => !entry.stop || stopped(stdout),
    () => false,
  )
  sending.delete(address)
  sent.state = ok ? 'ok' : 'failed'
  if (page.sent !== sent) return
  drawPages()
  await sleep(ok ? 1000 : 2000)
  if (ok) await refreshSessions()
  if (page.sent !== sent) return
  if (ok) showList(page.list)
  else page.sent = null
  drawPages()
}

function stopped(stdout) {
  try {
    return ['stopped', 'exited'].includes(JSON.parse(stdout).outcome)
  } catch {
    return false
  }
}

async function stillAsks(shown) {
  const session = overview(await listTerminals()).asking.find(({ address }) => address === shown.session.address)
  return Boolean(session) && isSame({ session, menu: await menuOf(session) }, shown)
}

// Presses the keys only if the session still asks what was on the deck.
async function answer(shown, presses) {
  const current = page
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
  if (current.list) current.ask = null
  else ask = null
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
