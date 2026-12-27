// Stream Deck entry file.
// Usage key: snapshot file written by the claude-hud status line, and `codex app-server`.
// Sessions, Team, Neue Session, Aufnahme and Prompts share the bundled profile.
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual, promisify } from 'node:util'
import { herdr } from './herdr.mjs'
import { recentProjects } from './projects.mjs'
import { PROMPT_TEXTS, promptsImage, promptsKeyImage } from './prompts.mjs'
import { recordImage, recordingImage } from './record.mjs'
import { justFinished, key, overview, pageImage, readMenu, sessionsImage } from './sessions.mjs'
import { projectsImage, startImage } from './start.mjs'
import { listImage, listPage, pageOf, readTexts, roster, teamImage, TEXTS, textsImage, textsPage } from './team.mjs'
import { claudeReading, codexReading, keyImage, newest } from './usage.mjs'

const USAGE = 'com.fafoooo.weekly-usage.key'
const SESSIONS = 'com.fafoooo.weekly-usage.sessions'
const TEAM = 'com.fafoooo.weekly-usage.team'
const START = 'com.fafoooo.weekly-usage.start'
const RECORD = 'com.fafoooo.weekly-usage.record'
const PROMPTS = 'com.fafoooo.weekly-usage.prompts'
const PAGE = 'com.fafoooo.weekly-usage.page'
const MINI = 1 // device type the bundled answer page is made for
const DEFAULTS = { [TEAM]: TEXTS, [PROMPTS]: PROMPT_TEXTS }

const PASTE = join(import.meta.dirname, 'paste.js')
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
const RECORD_EVERY_MS = 1000
const STATUS_TIMEOUT_MS = 5000
const STOP_TIMEOUT_MS = 10_000
const FRAME_MS = 125
const REDRAW_MS = 3000 // time a session gets to show its next screen after an answer
const SETTLE_MS = 400 // a press this soon after the keys changed was meant for the old ones

const argument = name => process.argv[process.argv.indexOf(name) + 1]
const devices = new Map(JSON.parse(argument('-info')).devices.map(({ id, type }) => [id, type]))
const keys = new Map() // context -> { action, device, slot, settings, image it shows }
const visible = action => [...keys.values()].some(key => key.action === action)
  || recordPage?.top.some(key => key.action === action)
const onPage = device => [...keys.values()].some(key => key.action === PAGE && key.device === device)

const socket = new WebSocket(`ws://127.0.0.1:${argument('-port')}`)
const send = message => socket.send(JSON.stringify(message))
socket.onopen = () => send({ event: argument('-registerEvent'), uuid: argument('-pluginUUID') })
socket.onclose = () => process.exit()
socket.onmessage = ({ data }) => {
  const { event, action, context, device, deviceInfo, payload } = JSON.parse(data)
  if (event === 'deviceDidConnect') devices.set(device, deviceInfo.type)
  if (event === 'willDisappear') {
    if (keys.delete(context) && action === PAGE && !onPage(device)) {
      if (recordPage?.device === device) recordPage = null
      if (page.list?.device === device || page.device === device) page = { kind: 'answer' }
    }
  }
  if (event === 'willAppear') {
    const { column, row } = payload.coordinates ?? {}
    keys.set(context, { action, device, slot: row * 3 + column, settings: payload.settings })
    if (action === PAGE) {
      if (page.list || page.device === device) page.since = Date.now()
      else if (ask) ask.since = Date.now()
    }
    if (DEFAULTS[action] && !payload.settings?.texts?.trim()) {
      send({ event: 'setSettings', context, payload: { texts: DEFAULTS[action] } })
    }
  }
  const shown = keys.get(context)
  if ((event === 'keyDown' || event === 'didReceiveSettings') && shown && payload.settings) shown.settings = payload.settings
  if (event !== 'willAppear' && event !== 'keyDown') return
  if (action === USAGE) refreshUsage()
  else {
    if (event === 'keyDown' && shown) pressKey(context, shown)
    drawSessions()
    if (action === RECORD) refreshRecording()
    else refreshSessions()
  }
}
setInterval(refreshClaude, CLAUDE_EVERY_MS)
setInterval(refreshCodex, CODEX_EVERY_MS)
setInterval(refreshSessions, SESSIONS_EVERY_MS)
setInterval(refreshRecording, RECORD_EVERY_MS)
setInterval(() => {
  frame++
  drawSessionKey()
  if (frame % 2 === 0) drawPages()
}, FRAME_MS)

function draw(action, svg) {
  for (const [context, key] of keys) {
    const shown = page.kind === 'record' && key.action === PAGE ? page.top[key.slot]?.action ?? PAGE : key.action
    if (shown !== action) continue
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
let recordPage = null // The recording page to come back to from the other pages.
let starting = null
let pasting = null
let frame = 0
let looking
let answering = false

function drawSessions() {
  drawSessionKey()
  drawPages()
  if (page.kind === 'record') drawUsage()
}

function drawSessionKey() {
  if (view === undefined) return
  const cheer = view && justFinished(terminals, Date.now())
  draw(SESSIONS, () => sessionsImage(view, frame, cheer))
}

function drawPages() {
  const step = Math.floor(frame / 2)
  draw(START, () => startImage(step))
  draw(PROMPTS, () => promptsKeyImage(step))
  if (view !== undefined) draw(TEAM, () => teamImage(crew, step))
  const now = Date.now()
  draw(RECORD, () => recordImage(recordStarting === 'busy' ? null : note, recordStarting, step, now))
  if (page.kind === 'record') {
    const armed = now < page.armedUntil
    const stopping = noteCommand === 'stop'
    draw(PAGE, slot => slot < 3 ? key({ back: '#000' }, '') : recordingImage(slot, note, { armed, stopping }, step, now))
    return
  }
  if (page.kind === 'projects') {
    const contents = pageOf(page.list.projects, page.list.index)
    draw(PAGE, slot => projectsImage(slot, contents, starting, step))
    return
  }
  if (page.kind === 'prompts') {
    const contents = pageOf(page.list.prompts, page.list.index)
    draw(PAGE, slot => promptsImage(slot, contents, pasting))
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
    if (page.kind === 'answer' || page.kind === 'record') await refreshAsk(page)
  } catch (error) {
    console.error('Herdr:', error.message)
    view = crew = ask = null
    if (page.list && page.kind !== 'projects' && page.kind !== 'prompts') closePage(page.list.device)
  }
  drawSessions()
  if (!view || ask || page.list || page.kind === 'record') return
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
    if (page.kind === 'record') page = { kind: 'answer', device, since: Date.now() }
    else if (page.list) page = { kind: 'answer' }
    switchToAnswers(device)
  } else openHerdr()
}

async function openTeam(context, device, texts, current) {
  if (devices.get(device) !== MINI) return openHerdr()
  await refreshSessions()
  if (!keys.has(context) || (current && current !== page)) return
  if (!crew?.length) return openHerdr()
  showList({ device, texts: readTexts(texts) })
  switchToAnswers(device)
}

async function openProjects(context, device, current) {
  if (devices.get(device) !== MINI) return openHerdr()
  const projects = await recentProjects(homedir())
  if (!keys.has(context) || (current && current !== page)) return
  if (!projects.length) return openHerdr()
  const active = projects.findIndex(project => project.folder === starting?.project.folder)
  const index = Math.floor(Math.max(0, active) / 3)
  page = { kind: 'projects', list: { device, projects, index }, since: Date.now() }
  switchToAnswers(device)
}

function openPrompts(context, device, texts) {
  if (devices.get(device) !== MINI) return send({ event: 'showAlert', context })
  page = { kind: 'prompts', list: { device, prompts: readTexts(texts, PROMPT_TEXTS), index: 0 }, since: Date.now() }
  switchToAnswers(device)
}

function closePage(device) {
  if (recordPage?.device === device) {
    if (page.kind !== 'record' && note) return showRecording()
    recordPage = null
  }
  if (page.list?.device === device || page.device === device) page = { kind: 'answer' }
  // The old contexts are still registered until Stream Deck reports the profile change.
  for (const [context, key] of keys) {
    if (key.action === PAGE && key.device === device) keys.delete(context)
  }
  switchTo(device, {})
}

function switchToAnswers(device) {
  if (!onPage(device)) switchTo(device, { profile: 'answers' })
}

const switchTo = (device, payload) =>
  send({ event: 'switchToProfile', context: argument('-pluginUUID'), device, payload })

const openHerdr = () => spawn('open', ['-b', 'dev.herdr.app'], { stdio: 'ignore' }).on('error', console.error)

function pressKey(context, key, current) {
  const { action, device, slot, settings } = key
  if (action === SESSIONS) openPage(device)
  if (action === TEAM) openTeam(context, device, settings?.texts, current)
  if (action === START) openProjects(context, device, current)
  if (action === PROMPTS) openPrompts(context, device, settings?.texts)
  if (action === USAGE) refreshUsage()
  if (action === RECORD) pressRecord(context, device)
  if (action === PAGE) pressPage(context, slot, device)
}

function pressPage(context, slot, device) {
  if (page.kind === 'record') return pressRecording(context, slot, device)
  if (slot === 5) {
    if (page.kind === 'texts' || (page.kind === 'answer' && page.list)) return showList(page.list, page.list.index)
    return closePage(device)
  }
  if (page.kind === 'projects') return pressProject(slot)
  if (page.kind === 'prompts') return pressPrompt(slot)
  if (page.kind === 'list') return pressList(slot)
  if (page.kind === 'texts') return pressTexts(slot)
  if ((page.list || page.device === device) && settling(page)) return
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

// The one of `all` on the key. An arrow turns the page instead.
function pick(slot, all) {
  const { list } = page
  const { items, page: index, pages } = pageOf(all, list.index)
  if (!arrow(slot, pages)) return settling(page) ? undefined : items[slot]
  list.index = index + (slot === 3 ? -1 : 1)
  page.since = Date.now()
}

function pressProject(slot) {
  const project = pick(slot, page.list.projects)
  if (project && !starting) startProject(page, project)
}

function pressPrompt(slot) {
  if (pasting) return
  const entry = pick(slot, page.list.prompts)
  if (entry) pastePrompt(page, entry)
}

async function pastePrompt(current, entry) {
  pasting = { entry, state: 'busy' }
  const error = await run('osascript', ['-l', 'JavaScript', PASTE, entry.text], { env, timeout: 10_000 })
    .then(() => null, error => error)
  if (error) console.error('Paste:', error.stderr || error.signal || error.code) // the message would contain the prompt
  pasting.state = error ? 'failed' : 'ok'
  if (page === current) drawPages()
  await sleep(error ? 2000 : 1000)
  pasting = null
  if (page !== current) return
  if (error) drawPages()
  else closePage(current.list.device)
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

// --- Aufnahme key ------------------------------------------------------------------------------

let note = null
let noteCommand = null
let checkingNote
let recordStarting = null
let recordFailure

const vowen = (args, timeout) => run('vowen', args, { env, timeout })

async function readRecording() {
  try {
    const { stdout } = await vowen(['status', '--json', '--no-launch'], STATUS_TIMEOUT_MS)
    return JSON.parse(stdout).notesSession ?? null
  } catch {
    return null
  }
}

function checkRecording(fresh = false) {
  if (!fresh && checkingNote) return checkingNote
  const check = readRecording().then(next => {
    if (checkingNote !== check) return
    checkingNote = null
    note = next
    if (!note && recordPage) {
      if (page.kind === 'record') closePage(recordPage.device)
      else recordPage = null
    }
    drawPages()
  })
  checkingNote = check
  return check
}

function refreshRecording() {
  if (recordPage || visible(RECORD) || noteCommand === 'stop') return checkRecording()
}

async function changeNote(command) {
  noteCommand = command
  const end = Date.now() + STOP_TIMEOUT_MS
  const error = await vowen(['notes', command], command === 'start' ? 60_000 : STOP_TIMEOUT_MS)
    .then(() => null, error => error)
  if (error) console.error('Vowen:', error.message)
  // A poll that was sent before the command finished cannot tell us its result.
  await checkRecording(true)
  if (command === 'stop' && !error) {
    while (note && Date.now() < end) await sleep(100)
  }
  noteCommand = null
  return error
}

async function pressRecord(context, device) {
  if (noteCommand === 'start') return
  await checkRecording()
  if (noteCommand === 'start' || !keys.has(context)) return
  if (note) {
    if (devices.get(device) === MINI) openRecording(device)
    else spawn('open', ['-b', 'com.vowen.app'], { stdio: 'ignore', env }).on('error', console.error)
    return
  }
  if (noteCommand) return
  clearTimeout(recordFailure)
  recordStarting = 'busy'
  drawPages()
  const error = await changeNote('start')
  recordStarting = null
  if (note) {
    if (devices.get(device) === MINI && keys.has(context)) openRecording(device)
  } else {
    if (!error) console.error('Vowen: no recording after start')
    recordStarting = 'failed'
    recordFailure = setTimeout(() => { recordStarting = null }, 2000)
  }
  drawPages()
}

function openRecording(device) {
  const top = []
  for (const key of keys.values()) {
    if (key.device === device && key.action !== PAGE && key.slot < 3) top[key.slot] = key
  }
  recordPage = { device, top }
  showRecording()
  switchToAnswers(device)
}

function showRecording() {
  page = { kind: 'record', ...recordPage, since: Date.now(), armedUntil: 0 }
  drawSessions()
}

function pressRecording(context, slot, device) {
  const armed = Date.now() < page.armedUntil
  page.armedUntil = 0
  if (slot === 5 || page.top[slot]?.action === RECORD) return closePage(device)
  if (slot < 3) {
    const key = page.top[slot]
    if (key) pressKey(context, key, page)
    return
  }
  if (noteCommand || (settling(page) && !(slot === 4 && armed))) return
  if (slot === 3) changeNote(note.paused ? 'resume' : 'pause')
  if (slot === 4) {
    if (armed) changeNote('stop')
    else page.armedUntil = Date.now() + 3000
  }
}

// --- Usage key ---------------------------------------------------------------------------------

const usage = { claude: null, codex: null }
const drawUsage = () => draw(USAGE, () => keyImage(usage, Date.now()))

function refreshUsage() {
  drawUsage()
  refreshClaude()
  refreshCodex()
}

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
