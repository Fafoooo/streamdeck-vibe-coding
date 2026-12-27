// The real plugin as a child process, between a stand-in for the Stream Deck app and a fake `hc`.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = fileURLToPath(new URL('./com.fafoooo.weekly-usage.sdPlugin/plugin.mjs', import.meta.url))
const UUID = 'com.fafoooo.weekly-usage'
const PAGE = [0, 1, 2, 3, 4, 5]
const DEFAULT_TEXTS = `Weiter | mach weiter, wo du aufgehört hast
Stand | gib mir eine kurze Zusammenfassung, wo wir stehen
Nächstes | was würdest du als Nächstes machen?
Was fehlt | was fehlt jetzt noch?
Passt | ja, passt so, mach das
Erklären | erklär mir das kürzer und einfacher
Prüfen | schau nochmal drüber, ob alles stimmt
! Push & Merge | push es und merge es nach main`
const TEXTS = 'Hallo | -n sag hallo | bitte\n! Weg | alles weg' // one page: Hallo, Weg, Stopp

// Herdr as `hc` shows it. terminals.json: { terminals, down }, behaviour.json: { exit, outcome, delay }.
const HC = `
const fs = require('node:fs')
const file = name => process.env.HOME + '/' + name
const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'))
const log = entry => fs.appendFileSync(file('log'), JSON.stringify(entry) + '\\n')
const args = process.argv.slice(2)
if (args[0] === 'connect') {
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line)
    const state = read('terminals.json')
    const terminal = state.terminals.find(each => each.address === params.terminal)
    let reply = { result: {} }
    if (method === 'terminal.list') reply = state.down ? { error: { message: 'down' } } : { result: { terminals: state.terminals } }
    if (method === 'terminal.read') reply = { result: { text: terminal?.screen ?? '' } }
    if (method === 'terminal.keys') {
      log(['keys', params.terminal, ...params.keys])
      terminal.status = { state: 'working' }
      fs.writeFileSync(file('terminals.json'), JSON.stringify(state))
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...reply }) + '\\n')
  })
} else {
  if (process.env.HC_TERMINAL_ID) args[args.length - 1] = '<hc from="' + process.env.HC_TERMINAL_ID + '">' + args.at(-1) + '</hc>'
  log(args)
  const { exit = 0, outcome = 'stopped', delay = 0 } = read('behaviour.json')
  setTimeout(() => {
    if (args[0] === 'interrupt') console.log(JSON.stringify({ key: 'esc', outcome }))
    process.exitCode = exit
  }, delay)
}`

// Herdr as `herdr-app` shows it. behaviour.json: { spaces, ls, do, delay, stdout, noWindow }: the exit codes of
// `ls` and `do`, the time `do` takes, what `ls` prints instead, and no window until `open` was called.
const APP = `
const fs = require('node:fs')
const file = name => process.env.HOME + '/' + name
const args = process.argv.slice(2)
const opened = fs.existsSync(file('log')) && fs.readFileSync(file('log'), 'utf8').includes('["open"]')
fs.appendFileSync(file('log'), JSON.stringify([process.env.HC_TERMINAL_ID ? 'herdr-app with HC_TERMINAL_ID' : 'herdr-app', ...args]) + '\\n')
const { spaces = [], ls = 0, do: done = 0, delay = 0, stdout, noWindow } = JSON.parse(fs.readFileSync(file('behaviour.json'), 'utf8'))
const exit = noWindow && !opened ? 2 : args[0] === 'ls' ? ls : done
setTimeout(() => {
  if (!exit) process.stdout.write(args[0] === 'ls' ? stdout ?? JSON.stringify({ spaces }) : '{}')
  process.exitCode = exit
}, args[0] === 'do' ? delay : 0)`

// Vowen as `vowen` shows it. vowen.json: { notesSession, down }, behaviour.json: { vowen: { exit, keep, delay,
// statusDelay, stdout } }: the exit code of a `notes` command, whether it changes nothing, the time it and `status`
// take, and what `status` prints instead. Every `status` leaves a mark in `asked` when it begins.
const VOWEN = `
const fs = require('node:fs')
const file = name => process.env.HOME + '/' + name
const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'))
const args = process.argv.slice(2)
const { exit = 0, keep, delay = 0, statusDelay = 0, stdout } = read('behaviour.json').vowen ?? {}
const { notesSession = null, down } = read('vowen.json')
if (args[0] === 'status') {
  fs.appendFileSync(file('asked'), '.')
  setTimeout(() => {
    if (args.join(' ') !== 'status --json --no-launch') process.exitCode = 1
    else if (down) process.exitCode = 3
    else process.stdout.write(stdout ?? JSON.stringify({ recording: false, notesSession }))
  }, statusDelay)
} else {
  fs.appendFileSync(file('log'), JSON.stringify(['vowen', ...args]) + '\\n')
  setTimeout(() => {
    const { notesSession: note = null, down } = read('vowen.json')
    const [group, verb] = args
    const now = Date.now()
    const next = {
      start: () => !note && { startedAt: now, paused: false, pausedAt: null, pausedMs: 0 },
      pause: () => note && { ...note, paused: true, pausedAt: now },
      resume: () => note && { ...note, paused: false, pausedAt: null, pausedMs: note.pausedMs + now - (note.pausedAt ?? now) },
      stop: () => note && null,
    }[verb]?.()
    if (down && verb !== 'start') process.exitCode = 3
    else if (group !== 'notes' || next === undefined || (verb === 'start' ? !next : !note)) process.exitCode = 1
    else {
      if (!keep) {
        fs.writeFileSync(file('vowen.tmp'), JSON.stringify({ notesSession: next }))
        fs.renameSync(file('vowen.tmp'), file('vowen.json'))
      }
      process.exitCode = exit
    }
  }, delay)
}`

// The script that presses Cmd+V. behaviour.json: { paste: { exit, delay } }.
const OSASCRIPT = `
const fs = require('node:fs')
const file = name => process.env.HOME + '/' + name
const [flag, language, script, ...texts] = process.argv.slice(2)
const known = flag === '-l' && language === 'JavaScript' && script.endsWith('/paste.js') && fs.existsSync(script)
fs.appendFileSync(file('log'), JSON.stringify([known ? 'paste' : 'osascript', ...texts]) + '\\n')
const { exit = 0, delay = 0 } = JSON.parse(fs.readFileSync(file('behaviour.json'), 'utf8')).paste ?? {}
if (exit) console.error('no permission')
setTimeout(() => { process.exitCode = exit }, delay)`

const session = (name, state = 'idle', age = 0, extra) => ({
  address: `addr-${name}`, state: 'live', status: { state }, status_ms: 1_000_000 - age, created_ms: age, turn: 1,
  labels: { where: `${name} / 1` }, cwd: `/home/me/${name}`, ...extra,
})
const asking = (name, age, option) => session(name, 'blocked', age, {
  status: { state: 'blocked', kind: 'question' },
  screen: `  Which one?\n  ❯ 1. ${option}\n    2. Other\n    3. Type something else\n\n  enter to select · esc to cancel`,
})

async function until(check, what, ms = 5000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out: ${typeof what === 'function' ? what() : what}`)
    await sleep(20)
  }
}

// The own deck: action, context, slot. Contexts that start with "p" are those of the bundled page.
const OWN = [['team', 't', 0], ['sessions', 's', 1], ['start', 'n', 2], ['record', 'r', 5]]
const PROMPTS = [['prompts', 'q', 0], ['record', 'r', 5]]
const LINES = 'Eins | -n mach "eins" | $HOME\nZwei | mach zwei\nDrei | c\nVier | d\nFünf | e\nSechs | f\nSieben | g'

async function deck(t, terminals, { texts = TEXTS, type = 1, own = OWN } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'deck-')))
  const bin = join(home, '.local/bin')
  mkdirSync(bin, { recursive: true })
  symlinkSync(process.execPath, join(bin, 'node')) // a shebang cannot hold a path with spaces
  writeFileSync(join(bin, 'hc'), `#!${bin}/node\n${HC}`)
  // Never the real app. Only Vowen is told apart.
  writeFileSync(join(bin, 'open'), `#!/bin/sh
if [ "$*" = "-b com.vowen.app" ]; then echo '["open","-b","com.vowen.app"]'; else echo '["open"]'; fi >> "$HOME/log"
`)
  writeFileSync(join(bin, 'vowen'), `#!${bin}/node\n${VOWEN}`) // never the real one
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\necho . >> "$HOME/codex"\n') // never the real one
  writeFileSync(join(bin, 'herdr-app'), `#!${bin}/node\n${APP}`) // never the real one either
  writeFileSync(join(bin, 'osascript'), `#!${bin}/node\n${OSASCRIPT}`) // never the real one: it would type into the app in front
  for (const name of ['hc', 'open', 'herdr-app', 'vowen', 'codex', 'osascript']) chmodSync(join(bin, name), 0o755)
  const put = (name, value) => {
    writeFileSync(join(home, `${name}.tmp`), JSON.stringify(value))
    renameSync(join(home, `${name}.tmp`), join(home, name))
  }
  put('terminals.json', { terminals })
  put('behaviour.json', {})
  put('vowen.json', {})

  const images = new Map() // context -> SVG on that key
  const switches = []
  const settings = []
  const alerts = []
  let stored = { texts }
  let socket, onPage = false, errors = ''

  const send = message => {
    const body = Buffer.from(JSON.stringify(message))
    socket.write(Buffer.concat([Buffer.from([0x81, 126, body.length >> 8, body.length & 255]), body]))
  }
  // The keys of the bundled page have no settings of their own.
  const where = (name, slot) => ({ coordinates: { column: slot % 3, row: Math.floor(slot / 3) }, settings: name === 'page' ? {} : stored })
  const page = PAGE.map(slot => ['page', `p${slot}`, slot])
  const show = (list, event) => {
    for (const [name, context, slot] of list) {
      if (event === 'willDisappear') images.delete(context)
      send({ event, action: `${UUID}.${name}`, context, device: 'D', payload: where(name, slot) })
    }
  }
  const turn = () => {
    onPage = !onPage
    show(onPage ? own : page, 'willDisappear')
    show(onPage ? page : own, 'willAppear')
  }
  const receive = message => {
    if (message.event === 'registerPlugin') show(own, 'willAppear')
    if (message.event === 'setImage' && message.context.startsWith('p') === onPage) images.set(message.context, decodeURIComponent(message.payload.image)) // the app drops the rest
    if (message.event === 'setSettings') {
      settings.push(message)
      stored = message.payload
    }
    if (message.event === 'showAlert') alerts.push(message.context)
    if (message.event === 'switchToProfile') {
      switches.push(message.payload.profile ?? 'own')
      if (Boolean(message.payload.profile) !== onPage) turn()
    }
  }

  const server = createServer()
  server.on('upgrade', (request, upgraded) => {
    socket = upgraded
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    let buffer = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', data => {
      buffer = Buffer.concat([buffer, data])
      while (buffer.length > 6) {
        let length = buffer[1] & 127, start = 2
        if (length === 126) [length, start] = [buffer.readUInt16BE(2), 4]
        else if (length === 127) [length, start] = [Number(buffer.readBigUInt64BE(2)), 10]
        if (buffer.length < start + 4 + length) return
        const mask = buffer.subarray(start, start + 4)
        const body = Buffer.from(buffer.subarray(start + 4, start + 4 + length)).map((byte, i) => byte ^ mask[i % 4])
        const text = (buffer[0] & 15) === 1
        buffer = buffer.subarray(start + 4 + length)
        if (text) receive(JSON.parse(Buffer.from(body).toString()))
      }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const info = JSON.stringify({ devices: [{ id: 'D', type }] })
  const plugin = spawn(process.execPath,
    [PLUGIN, '-port', server.address().port, '-pluginUUID', 'U1', '-registerEvent', 'registerPlugin', '-info', info],
    { stdio: ['ignore', 'ignore', 'pipe'], env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: 't9' } }) // the app was started from a terminal
  plugin.stderr.on('data', chunk => { errors += chunk })
  t.after(async () => {
    if (plugin.exitCode === null) await new Promise(resolve => plugin.on('exit', resolve).kill())
    socket?.destroy()
    server.close()
    rmSync(home, { recursive: true, force: true })
  })

  const words = context => [...(images.get(context) ?? '').matchAll(/<text[^>]*>([^<]*)</g)]
    .map(([, text]) => text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code))).join(' ')
  const dump = () => `${[...images.keys()].sort().map(context => `${context}=${words(context)}`).join(', ')}\n${errors}`
  const self = {
    put, switches, settings, alerts, words,
    image: context => images.get(context),
    errors: () => errors,
    // Without what the usage key logs when it has nothing to read.
    complaints: () => errors.replace(/^(Claude snapshot|Codex limits):.*\n/gm, ''),
    // The calls of `herdr-app`, and those of them that start something.
    app: () => self.log().filter(([command]) => command.startsWith('herdr-app')),
    starts: () => self.app().filter(([, command]) => command === 'do'),
    // A repository in the home folder that Claude Code has worked in, `age` minutes ago.
    project: (name, age) => {
      const folder = join(home, 'code', name)
      const store = join(home, '.claude/projects', `-code-${name}`)
      mkdirSync(join(folder, '.git'), { recursive: true })
      mkdirSync(store, { recursive: true })
      writeFileSync(join(store, 'a.jsonl'), `${JSON.stringify({ cwd: folder })}\n`)
      const when = new Date(Date.now() - age * 60_000)
      utimesSync(join(store, 'a.jsonl'), when, when)
      return folder
    },
    // From the own deck to the list of projects.
    projects: async first => {
      await self.sees('n', /Neue Session/)
      await self.press('n')
      await self.sees('p0', first)
      await self.sees('p5', /Zurück/)
    },
    // From the own deck to the prompts.
    prompts: async first => {
      await self.sees('q', /Prompts/)
      await self.press('q')
      await self.sees('p0', first)
      await self.sees('p5', /Zurück/)
    },
    log: () => existsSync(join(home, 'log')) ? readFileSync(join(home, 'log'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    sees: (context, pattern, ms) => until(() => pattern.test(words(context)), () => `${context} to show ${pattern}; ${dump()}`, ms),
    // The current page as the squares below an arrow show it, for example "2/3".
    at: place => until(() => {
      const squares = [...(images.get('p4') ?? '').matchAll(/ y="112"[^>]*fill="([^"]+)"/g)]
      return place === `${squares.findIndex(([, color]) => color === '#fff') + 1}/${squares.length}`
    }, () => `page ${place}; ${dump()}`),
    // A key that is on the deck and has nothing written on it.
    empty: context => until(() => images.has(context) && !words(context), () => `${context} to be empty; ${dump()}`),
    logged: count => until(() => self.log().length >= count, () => `${count} calls, got ${JSON.stringify(self.log())}; ${dump()}`),
    home: () => until(() => !onPage && images.has(own[0][1]), () => `the own deck; ${dump()}`),
    // Presses at once. `press` first lets the plugin's settle time of 400 ms pass.
    tap: context => {
      const [name, , slot] = own.find(([, each]) => each === context) ?? ['page', context, Number(context[1])]
      send({ event: 'keyDown', action: `${UUID}.${name}`, context, device: 'D', payload: where(name, slot) })
    },
    press: async context => {
      await sleep(450)
      self.tap(context)
    },
    // From the own deck to the list; `first` is what its first key has to show.
    list: async first => {
      await self.sees('t', /\d Sessions?/)
      await self.press('t')
      await self.sees('p0', first)
      await self.sees('p5', /Zurück/)
    },
    // Changes Vowen "in the app": a recording that has been running for `ms`.
    record: (ms = 5000, extra) => put('vowen.json', { notesSession: { startedAt: Date.now() - ms, paused: false, pausedAt: null, pausedMs: 0, ...extra } }),
    // The `vowen notes` commands.
    notes: () => self.log().filter(([command]) => command === 'vowen').map(([, ...args]) => args.join(' ')),
    // How often Vowen was asked for its status, and Codex for its limits.
    asked: () => existsSync(join(home, 'asked')) ? readFileSync(join(home, 'asked'), 'utf8').length : 0,
    codex: () => existsSync(join(home, 'codex')) ? readFileSync(join(home, 'codex'), 'utf8').split('\n').length - 1 : 0,
    nextStatus: () => {
      const seen = self.asked()
      return until(() => self.asked() > seen, 'a look at Vowen')
    },
    // The lower row of the recording page.
    recording: async () => {
      await self.sees('p3', /^(Pause|Weiter)$/)
      await self.sees('p4', /^Stopp$/)
      await self.sees('p5', /\d:\d\d.*Zurück/)
    },
    // From the own deck to the recording page, while Vowen records.
    open: async () => {
      self.record()
      await self.sees('r', /\d:\d\d/)
      await self.press('r')
      await self.recording()
    },
    // The app switches back to the own profile by itself.
    leave: () => turn(),
    // The texts of the Team key are changed in the app, while it is on the deck.
    edit: texts => {
      stored = { texts }
      send({ event: 'didReceiveSettings', action: `${UUID}.team`, context: 't', device: 'D', payload: where('team', 0) })
    },
    snapshot: percent => {
      mkdirSync(join(home, '.claude/plugins/claude-hud'), { recursive: true })
      put('.claude/plugins/claude-hud/usage.json', { seven_day: { used_percentage: percent, resets_at: new Date(Date.now() + 86_400_000).toISOString() }, updated_at: new Date().toISOString() })
    },
  }
  return self
}

describe('flows', { concurrency: true }, () => {
  test('writes the default texts into blank settings', async t => {
    for (const texts of [undefined, '  \n']) {
      const d = await deck(t, [session('shop')], { texts: texts ?? null })
      await until(() => d.settings.length, 'setSettings')
      assert.equal(d.settings[0].context, 't')
      assert.equal(d.settings[0].payload.texts.trim(), DEFAULT_TEXTS)
    }
    const d = await deck(t, [session('shop')])
    await d.sees('t', /1 Session/)
    assert.deepEqual(d.settings, [])
  })

  test('sends a text into a session and returns to the list, which stays although nobody asks', async t => {
    const d = await deck(t, [session('shop', 'idle', 1), session('blog', 'idle', 2)])
    await d.list(/shop/)
    await d.sees('p1', /blog/)
    await sleep(1300) // one look at Herdr
    assert.deepEqual(d.switches, ['answers'])
    await d.press('p1')
    await d.sees('p0', /Hallo/)
    await d.sees('p5', /blog.*Zurück/)
    await d.press('p0')
    await d.sees('p0', /✓ gesendet/)
    assert.deepEqual(d.log(), [['send', 'addr-blog', '--', '-n sag hallo | bitte']])
    await d.sees('p0', /^shop$/)
    assert.deepEqual(d.switches, ['answers'])
  })

  test('sends a confirm text only on the second press', async t => {
    const d = await deck(t, [session('shop')])
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p1', /Weg.*2× drücken/)
    await d.press('p1')
    await d.sees('p1', /Nochmal drücken/)
    await d.press('p2') // Stopp of a resting session: does nothing but disarm
    await d.press('p1')
    await d.sees('p1', /Nochmal drücken/)
    await sleep(3200) // too late for the second press
    d.tap('p1')
    await d.sees('p1', /Nochmal drücken/)
    await sleep(200)
    assert.deepEqual(d.log(), [])
    d.tap('p1') // at once: the second press is not delayed
    await d.sees('p1', /✓ gesendet/)
    assert.deepEqual(d.log(), [['send', 'addr-shop', '--', 'alles weg']])
  })

  test('stops only a working session', async t => {
    const d = await deck(t, [session('shop', 'working', 1), session('blog', 'idle', 2)])
    await d.list(/shop/)
    await d.press('p1')
    await d.sees('p5', /blog/)
    await d.press('p2')
    await sleep(300)
    assert.deepEqual(d.log(), [])
    d.tap('p5')
    await d.sees('p0', /^shop$/)
    await d.press('p0')
    await d.sees('p2', /Stopp/)
    d.put('behaviour.json', { outcome: 'running' })
    await d.press('p2')
    await d.sees('p2', /läuft noch/)
    d.put('behaviour.json', { outcome: 'stopped' })
    await d.sees('p2', /^Stopp$/)
    await d.press('p2')
    await d.sees('p2', /✓ gestoppt/)
    assert.deepEqual(d.log(), Array(2).fill(['interrupt', 'addr-shop', '--timeout', '4', '--json']))
    await d.sees('p0', /^shop$/)
  })

  test('stays on the texts when a send is refused', async t => {
    const d = await deck(t, [session('shop')])
    d.put('behaviour.json', { exit: 1 })
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p0', /Hallo/)
    await d.press('p0')
    await d.sees('p0', /nicht gesendet/)
    await d.sees('p0', /Hallo/)
    await sleep(300)
    assert.match(d.words('p5'), /shop.*Zurück/)
  })

  test('keeps the deck usable while it sends', async t => {
    const d = await deck(t, [session('shop', 'idle', 1), session('blog', 'idle', 2)])
    d.put('behaviour.json', { delay: 2500 })
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p5', /shop/)
    await d.press('p0')
    await d.sees('p0', /sende …/)
    await d.press('p1') // nothing else is armed or sent meanwhile
    await sleep(200)
    assert.doesNotMatch(d.words('p1'), /Nochmal/)
    d.tap('p5')
    await d.sees('p1', /^blog$/, 1000)
    await d.press('p1')
    await d.sees('p5', /blog/)
    await sleep(3500) // the send to shop has ended: the page of blog stays
    assert.match(d.words('p5'), /blog.*Zurück/)
    assert.equal(d.log().length, 1)
  })

  test('does not send twice when the page is opened again during a send', async t => {
    const d = await deck(t, [session('shop')])
    d.put('behaviour.json', { delay: 5000 })
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p0', /Hallo/)
    await d.press('p0')
    await d.sees('p0', /sende …/)
    d.tap('p5')
    await d.sees('p0', /^shop$/)
    d.tap('p5')
    await d.home()
    await d.list(/shop/) // all the way out and in again
    await d.press('p0')
    await d.sees('p0', /sende …/)
    await d.press('p0')
    await d.sees('p0', /✓ gesendet/, 8000)
    assert.equal(d.log().length, 1)
    await d.sees('p0', /^shop$/)
  })

  test('opens the texts on the page of the one under way', async t => {
    const d = await deck(t, [session('shop')], { texts: ['Eins', 'Zwei', 'Drei', 'Vier', 'Acht', 'Zehn'].map(word => `${word} | ${word}`).join('\n') })
    d.put('behaviour.json', { delay: 3000 })
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p0', /Eins/)
    await d.press('p4')
    await d.sees('p0', /Vier/)
    await d.press('p0')
    await d.sees('p0', /sende …/)
    d.tap('p5')
    await d.sees('p0', /^shop$/)
    await d.press('p0')
    await d.sees('p1', /Acht/)
    await d.sees('p0', /sende …/)
  })

  test('ignores a second press meant for the list', async t => {
    const d = await deck(t, [session('shop')])
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p0', /Hallo/)
    d.tap('p0')
    await sleep(300)
    assert.deepEqual(d.log(), [])
  })

  test('turns the pages of seven sessions', async t => {
    const names = ['shop', 'blog', 'docs', 'wiki', 'mail', 'play', 'tool']
    const all = names.map((name, i) => session(name, 'idle', i + 1))
    const d = await deck(t, all)
    await d.list(/shop/)
    d.tap('p0') // too soon after the keys changed
    await d.at('1/3')
    d.tap('p4') // arrows are not delayed
    await d.sees('p0', /^wiki$/)
    assert.deepEqual(['p1', 'p2'].map(d.words), ['mail', 'play'])
    d.tap('p4')
    await d.sees('p0', /^tool$/)
    await d.empty('p1')
    d.tap('p4')
    await d.sees('p0', /^shop$/)
    d.tap('p3')
    await d.sees('p0', /^tool$/)
    await d.at('3/3')
    d.put('terminals.json', { terminals: [...all, ...['neu', 'mehr', 'viel'].map((name, i) => session(name, 'idle', i + 8))] })
    await d.at('3/4') // a further page does not turn the open one
    assert.equal(d.words('p0'), 'tool')
    d.put('terminals.json', { terminals: all })
    await d.at('3/3')
    await d.press('p0')
    await d.sees('p5', /tool.*Zurück/)
    d.tap('p5') // back to the same page
    await d.sees('p0', /^tool$/)
    await d.at('3/3')
    await d.press('p0')
    await d.sees('p5', /tool.*Zurück/)
    await d.press('p0')
    await d.logged(1)
    d.put('terminals.json', { terminals: [...all.slice(0, 6), session('tool', 'working')] })
    await d.sees('p1', /^shop$/) // after a text the first page, where the session works now
    assert.equal(d.words('p0'), 'tool')
    await d.at('1/3')
    d.tap('p4')
    await d.sees('p0', /^docs$/)
    await d.press('p0')
    await d.sees('p5', /docs.*Zurück/)
    d.put('terminals.json', { terminals: all.filter(each => each.address !== 'addr-docs') })
    await d.sees('p0', /^shop$/) // its session has ended
    await d.at('1/2')
  })

  test('keeps the open list in order and ignores a press meant for the old one', async t => {
    const others = ['blog', 'docs', 'wiki', 'mail'].map((name, i) => session(name, 'idle', i + 2))
    const tool = (state, seen) => session('tool', state, 9, { turn: 2, labels: { where: 'tool / 1', 'herdr.seen': seen } })
    const d = await deck(t, [session('shop', 'idle', 1), ...others, tool('working', '1')])
    const names = () => ['p0', 'p1', 'p2'].map(d.words)
    const shows = (...expected) => until(() => names().join() === expected.join(), () => `${expected}, got ${names()}`)
    await d.list(/tool/)
    await d.sees('p2', /^blog$/)
    await sleep(450) // the list itself takes presses by now
    d.put('terminals.json', { terminals: [asking('shop', 1, 'Small'), ...others, tool('working', '1')] })
    await d.sees('p0', /^shop$/)
    d.tap('p0') // meant for tool
    await sleep(300)
    assert.deepEqual(names(), ['shop', 'tool', 'blog'])
    d.put('terminals.json', { terminals: [session('shop', 'idle', 1), ...others, tool('done', '1')] })
    await shows('✓ tool', 'shop', 'blog')
    d.put('terminals.json', { terminals: [session('shop', 'idle', 1), ...others, tool('done', '2')] }) // looked at in Herdr
    await shows('shop', 'blog', 'docs')
    d.tap('p4')
    await d.sees('p2', /^tool$/)
    d.put('terminals.json', { terminals: [...others, tool('done', '2')] }) // five fit on one page
    await d.sees('p4', /^tool$/)
    await shows('blog', 'docs', 'wiki')
  })

  test('goes back from the texts to the list and to the own deck, where the sessions key works as before', async t => {
    const d = await deck(t, [session('shop', 'idle', 1), asking('blog', 2, 'Small')])
    await d.list(/blog/)
    await d.press('p1')
    await d.sees('p0', /Hallo/)
    d.tap('p5')
    await d.sees('p0', /^blog$/)
    d.tap('p5')
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own'])
    await d.sees('s', /blog/)
    await d.press('s')
    await d.sees('p0', /Small/)
    d.tap('p5')
    await d.home()
    await d.press('s')
    await d.sees('p0', /Small/)
    d.put('terminals.json', { terminals: [session('shop')] }) // nobody asks: the page closes
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own', 'answers', 'own', 'answers', 'own'])
  })

  test('answers exactly the session that was opened from the list, then shows the list again', async t => {
    // blog asks longer, shop is the latest: the list has shop first, the sessions key would show blog
    const terminals = [asking('shop', 1, 'Small'), asking('blog', 2, 'Large')]
    const d = await deck(t, terminals)
    await d.list(/shop/)
    await d.press('p0')
    await d.sees('p0', /Small/)
    await sleep(1300) // it stays with that session
    assert.match(d.words('p0'), /Small/)
    d.tap('p5')
    await d.sees('p0', /^shop$/)
    await d.press('p0')
    await d.sees('p0', /Small/)
    await d.press('p0')
    await d.logged(1)
    assert.deepEqual(d.log(), [['keys', 'addr-shop', '1']])
    await d.sees('p0', /^blog$/) // the next one that asks, before shop, which works now
    await d.sees('p5', /^Zurück$/)
    await d.press('p0')
    await d.sees('p0', /Large/)
    d.put('terminals.json', { terminals: [session('shop', 'idle', 1), session('blog', 'idle', 2)] })
    await d.sees('p1', /^blog$/)
    assert.deepEqual(d.switches, ['answers'])
  })

  test('opens Herdr for a login, leaves a session that ends and gives up without Herdr', async t => {
    const login = session('shop', 'blocked', 1, { status: { state: 'blocked', kind: 'auth' } })
    const d = await deck(t, [login, session('blog', 'idle', 2)])
    await d.list(/shop/)
    await d.press('p0')
    await d.logged(1)
    assert.deepEqual(d.log(), [['open']])
    assert.match(d.words('p0'), /^shop$/)
    await d.press('p1')
    await d.sees('p5', /blog/)
    d.put('terminals.json', { terminals: [login] })
    await d.sees('p0', /^shop$/) // the list again
    await d.empty('p1')
    d.put('terminals.json', { terminals: [login], down: true })
    await d.home()
  })

  test('opens Herdr instead of an empty list', async t => {
    const d = await deck(t, [])
    await d.sees('t', /keine Session/)
    await d.press('t')
    await d.logged(1)
    assert.deepEqual(d.log(), [['open']])
    assert.deepEqual(d.switches, [])
  })
  // What a start was told: the command and the JSON, which is one argument.
  const told = ([command, verb, what, json, ...rest]) => {
    assert.deepEqual(rest, [])
    return [command, verb, what, JSON.parse(json)]
  }
  const start = (what, params) => ['herdr-app', 'do', what, { ...params, argv: ['claude'] }]

  test('opens the list of projects and starts Claude Code in a new space', async t => {
    const d = await deck(t, [])
    d.project('shop', 1)
    const blog = d.project('blog', 2)
    await d.sees('n', /Neue Session/)
    const first = d.image('n')
    await until(() => d.image('n') !== first, 'the start key to move')
    await d.projects(/^S shop$/)
    await d.sees('p1', /^B blog$/)
    assert.deepEqual(d.switches, ['answers'])
    assert.deepEqual(d.log(), [])
    await d.press('p1')
    await d.sees('p1', /läuft/)
    await d.home()
    await d.logged(3)
    const [ls, run, open] = d.log()
    assert.deepEqual(ls, ['herdr-app', 'ls'])
    assert.deepEqual(told(run), start('space.new', { name: 'blog', folder: blog }))
    assert.deepEqual(open, ['open'])
    assert.equal(d.log().length, 3)
    assert.deepEqual(d.switches, ['answers', 'own'])
  })

  test('opens a tab in the space of the project on this computer, not in one on another machine', async t => {
    const d = await deck(t, [])
    const shop = d.project('shop', 1)
    const docs = d.project('docs', 2)
    const blog = d.project('blog', 3)
    d.put('behaviour.json', { spaces: [
      { id: 'w0', name: 'shop 2', machine: '' }, { id: 'w1', name: 'shop' },
      { id: 'w2', name: 'docs', machine: '' }, { id: 'w3', name: 'blog', machine: 'server' },
    ] })
    for (const key of ['p0', 'p1', 'p2']) {
      await d.projects(/shop/)
      await d.press(key)
      await d.sees(key, /läuft/)
      await d.home()
    }
    assert.deepEqual(d.starts().map(told), [
      start('tab.new', { space: 'w1', folder: shop }),
      start('tab.new', { space: 'w2', folder: docs }),
      start('space.new', { name: 'blog', folder: blog }),
    ])
  })

  test('turns the pages of seven projects and goes back', async t => {
    const d = await deck(t, [])
    const names = ['shop', 'blog', 'docs', 'wiki', 'mail', 'play', 'tool']
    names.forEach((name, i) => d.project(name, i + 1))
    await d.projects(/shop/)
    await d.sees('p2', /docs/)
    await d.at('1/3')
    d.tap('p4')
    await d.sees('p0', /wiki/)
    await d.sees('p2', /play/)
    d.tap('p4')
    await d.sees('p0', /tool/)
    await d.empty('p1')
    d.tap('p4')
    await d.sees('p0', /shop/)
    d.tap('p3')
    await d.sees('p0', /tool/)
    await d.at('3/3')
    d.tap('p5')
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own'])
    assert.deepEqual(d.log(), [])
  })

  test('ignores a press on a project that was meant for the keys before', async t => {
    const d = await deck(t, [])
    ;['shop', 'blog', 'docs', 'wiki', 'mail', 'play'].forEach((name, i) => d.project(name, i + 1))
    await d.projects(/shop/)
    d.tap('p0') // too soon after the list appeared
    await sleep(300)
    assert.deepEqual(d.log(), [])
    d.tap('p4') // arrows are not delayed
    await d.sees('p0', /wiki/)
    d.tap('p0') // too soon after the page was turned
    await sleep(300)
    assert.deepEqual(d.log(), [])
    assert.match(d.words('p0'), /wiki/)
    await d.press('p0')
    await until(() => d.starts().length, 'a start')
  })

  test('opens Herdr when it has no window, then starts exactly once', async t => {
    const d = await deck(t, [])
    const shop = d.project('shop', 1)
    d.put('behaviour.json', { noWindow: true })
    await d.projects(/shop/)
    await d.press('p0')
    await d.sees('p0', /läuft/)
    await d.home()
    await until(() => d.log().filter(([command]) => command === 'open').length === 2, () => `two calls of open, got ${JSON.stringify(d.log())}`)
    assert.deepEqual(d.log().slice(0, 3), [['herdr-app', 'ls'], ['open'], ['herdr-app', 'ls']])
    assert.deepEqual(d.starts().map(told), [start('space.new', { name: 'shop', folder: shop })])
  })

  test('says when a start fails, does not repeat it and takes the next one', async t => {
    const d = await deck(t, [])
    d.project('shop', 1)
    d.put('behaviour.json', { do: 2 }) // even "no window" is not a reason to start twice
    await d.projects(/shop/)
    await d.press('p0')
    await d.sees('p0', /nicht gestartet/)
    await d.sees('p0', /^S shop$/)
    assert.equal(d.starts().length, 1)
    assert.ok(d.errors(), 'the reason on stderr')
    assert.deepEqual(d.switches, ['answers'])
    assert.deepEqual(d.log().filter(([command]) => command === 'open'), [])
    d.put('behaviour.json', {})
    await d.press('p0')
    await d.sees('p0', /läuft/)
    await d.home()
    assert.equal(d.starts().length, 2)
  })

  test('starts nothing when Herdr cannot list its spaces', async t => {
    const d = await deck(t, [])
    d.project('shop', 1)
    await d.projects(/shop/)
    for (const behaviour of [{ ls: 1 }, { stdout: 'not json' }]) {
      d.put('behaviour.json', behaviour)
      await d.press('p0')
      await d.sees('p0', /nicht gestartet/)
      await d.sees('p0', /^S shop$/)
    }
    assert.deepEqual(d.log(), Array(2).fill(['herdr-app', 'ls']))
    assert.deepEqual(d.switches, ['answers'])
  })

  test('takes one start at a time, also after the list is opened again', async t => {
    const d = await deck(t, [])
    d.project('shop', 1)
    d.project('blog', 2)
    d.put('behaviour.json', { delay: 4000 })
    await d.projects(/shop/)
    await d.press('p0')
    await d.sees('p0', /startet …/)
    await d.press('p0')
    await d.press('p1')
    await sleep(200)
    assert.match(d.words('p1'), /^B blog$/)
    d.tap('p5')
    await d.home()
    await d.projects(/startet …/)
    await d.press('p1')
    await d.sees('p0', /^S shop$/) // the start has ended
    await sleep(1500)
    assert.equal(d.starts().length, 1)
    assert.deepEqual(d.switches, ['answers', 'own', 'answers']) // and left the new list open
  })

  test('leaves the deck alone when a start ends after going back', async t => {
    const d = await deck(t, [session('wiki')])
    d.project('shop', 1)
    d.put('behaviour.json', { delay: 2000 })
    await d.projects(/shop/)
    await d.press('p0')
    await d.sees('p0', /startet …/)
    d.tap('p5')
    await d.home()
    await d.list(/wiki/) // another page is open when the start ends
    await sleep(3500)
    assert.equal(d.starts().length, 1)
    assert.match(d.words('p0'), /^wiki$/)
    assert.deepEqual(d.switches, ['answers', 'own', 'answers'])
  })

  test('keeps the list of projects open whatever Herdr and its sessions do', async t => {
    const d = await deck(t, [session('wiki')])
    d.project('shop', 1)
    await d.projects(/shop/)
    for (const state of [{ terminals: [], down: true }, { terminals: [asking('wiki', 1, 'Small')] }, { terminals: [] }]) {
      d.put('terminals.json', state)
      await sleep(1300) // one look at Herdr
      assert.match(d.words('p0'), /^S shop$/)
      assert.deepEqual(d.switches, ['answers'])
    }
    await d.press('p0')
    await d.home()
    assert.equal(d.starts().length, 1)
  })

  test('opens Herdr instead of a list without projects, and on other devices', async t => {
    for (const type of [1, 0]) {
      const d = await deck(t, [], { type })
      if (type !== 1) d.project('shop', 1)
      await d.sees('n', /Neue Session/)
      await d.press('n')
      await d.logged(1)
      await sleep(300)
      assert.deepEqual(d.log(), [['open']])
      assert.deepEqual(d.switches, [])
    }
  })

  // --- Prompts -----------------------------------------------------------------------------------

  test('writes the default prompts into blank settings', async t => {
    const d = await deck(t, [], { own: PROMPTS, texts: ' ' })
    await until(() => d.settings.length, 'setSettings')
    assert.equal(d.settings[0].context, 'q')
    assert.match(d.settings[0].payload.texts, /^Commit & Push \| /)
    await d.prompts(/Commit & Push/)
  })

  test('pastes a prompt once, sends it to no session and returns to the own deck', async t => {
    const d = await deck(t, [session('shop')], { own: PROMPTS, texts: LINES })
    d.put('behaviour.json', { paste: { delay: 500 } })
    await d.prompts(/^Eins$/)
    await d.press('p0')
    await d.sees('p0', /fügt ein/)
    d.tap('p0')
    d.tap('p1')
    d.tap('p4') // the page stays, so that the outcome can be seen
    await d.sees('p0', /✓ eingefügt/)
    await d.home()
    assert.deepEqual(d.log(), [['paste', '-n mach "eins" | $HOME']])
    assert.deepEqual(d.switches, ['answers', 'own'])
  })

  test('turns the pages of the prompts and ignores a press meant for the keys before', async t => {
    const d = await deck(t, [], { own: PROMPTS, texts: LINES })
    await d.prompts(/^Eins$/)
    await d.at('1/3')
    d.tap('p3')
    await d.sees('p0', /^Sieben$/)
    d.tap('p0') // too soon after the page was turned
    await d.empty('p1')
    d.tap('p4')
    await d.sees('p0', /^Eins$/)
    d.tap('p4')
    await d.sees('p0', /^Vier$/)
    await sleep(300)
    assert.deepEqual(d.log(), [])
    d.tap('p5')
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own'])
  })

  test('says when a prompt could not be pasted, and takes the next one', async t => {
    const d = await deck(t, [], { own: PROMPTS, texts: LINES })
    d.put('behaviour.json', { paste: { exit: 1 } })
    await d.prompts(/^Eins$/)
    await d.press('p0')
    await d.sees('p0', /nicht eingefügt/)
    await d.sees('p0', /^Eins$/)
    assert.match(d.errors(), /Paste: no permission/)
    assert.doesNotMatch(d.errors(), /mach/) // no prompts in the log
    d.put('behaviour.json', {})
    await d.press('p1')
    await d.sees('p1', /✓ eingefügt/)
    await d.home()
    assert.equal(d.log().length, 2)
  })

  test('leaves the deck alone when a paste ends after going back, and takes one at a time', async t => {
    const d = await deck(t, [], { own: PROMPTS, texts: LINES })
    d.put('behaviour.json', { paste: { delay: 1500 } })
    await d.prompts(/^Eins$/)
    await d.press('p0')
    await d.sees('p0', /fügt ein/)
    d.tap('p5')
    await d.home()
    await d.prompts(/^Eins$/)
    await d.press('p1') // the clipboard still belongs to the first one
    await sleep(2500)
    assert.deepEqual(d.log(), [['paste', '-n mach "eins" | $HOME']])
    assert.deepEqual(d.switches, ['answers', 'own', 'answers'])
    await d.press('p1')
    await until(() => d.log().length === 2, 'the second paste')
  })

  test('keeps the prompts open whatever Herdr and its sessions do', async t => {
    const d = await deck(t, [session('wiki')], { own: PROMPTS, texts: LINES })
    await d.prompts(/^Eins$/)
    for (const state of [{ terminals: [], down: true }, { terminals: [asking('wiki', 1, 'Small')] }, { terminals: [] }]) {
      d.put('terminals.json', state)
      await sleep(1300) // one look at Herdr
      assert.match(d.words('p0'), /^Eins$/)
    }
    assert.deepEqual(d.switches, ['answers'])
  })

  test('returns from the prompts to the recording page', async t => {
    const d = await deck(t, [], { own: PROMPTS, texts: LINES })
    await d.open()
    await d.press('p0')
    await d.sees('p0', /^Eins$/)
    await d.press('p0')
    await d.sees('p0', /✓ eingefügt/)
    await d.recording()
    await d.sees('p0', /Prompts/)
    assert.deepEqual(d.switches, ['answers'])
  })

  test('shows a warning instead of the prompts on other devices', async t => {
    const d = await deck(t, [], { own: PROMPTS, texts: LINES, type: 0 })
    await d.sees('q', /Prompts/)
    await d.press('q')
    await until(() => d.alerts.length, 'showAlert')
    assert.deepEqual(d.alerts, ['q'])
    assert.deepEqual(d.switches, [])
  })

  // --- Aufnahme ----------------------------------------------------------------------------------

  test('starts a recording, one at a time, and opens its page', async t => {
    const d = await deck(t, [session('shop')])
    d.put('vowen.json', { down: true }) // the app is not running: start brings it up
    await d.sees('r', /^Aufnahme$/)
    const first = d.image('r')
    await until(() => d.image('r') !== first, 'the record key to move')
    d.put('behaviour.json', { vowen: { delay: 1500 } })
    d.tap('r')
    await d.sees('r', /startet …/)
    d.tap('r')
    await d.recording()
    await d.sees('p0', /1 Session/)
    await sleep(300)
    assert.deepEqual(d.notes(), ['notes start'])
    assert.deepEqual(d.switches, ['answers'])
    assert.equal(d.complaints(), '') // a status that fails is not logged
  })

  test('says when a start fails, and believes the status over the exit code', async t => {
    const d = await deck(t, [])
    d.put('behaviour.json', { vowen: { exit: 1, keep: true } })
    await d.sees('r', /^Aufnahme$/)
    d.tap('r')
    await d.sees('r', /nicht gestartet/)
    const failed = Date.now()
    await d.sees('r', /^Aufnahme$/)
    assert.ok(Date.now() - failed > 1500, 'shown for two seconds')
    assert.ok(d.errors(), 'the reason on stderr')
    assert.deepEqual(d.switches, [])
    d.put('behaviour.json', { vowen: { exit: 1 } }) // fails, but records
    d.tap('r')
    await d.recording()
    assert.deepEqual(d.notes(), ['notes start', 'notes start'])
  })

  test('takes no status for the state after a command that was asked for before it ended', async t => {
    const d = await deck(t, [])
    d.put('behaviour.json', { vowen: { statusDelay: 1200 } })
    await d.sees('r', /^Aufnahme$/)
    await d.nextStatus()
    d.tap('r') // this status is still under way and knows of no recording
    await d.recording()
    await sleep(450)
    await d.nextStatus()
    d.tap('p3') // this one knows of no pause
    await d.sees('p3', /^Weiter$/)
    for (const end = Date.now() + 2000; Date.now() < end; await sleep(20)) assert.equal(d.words('p3'), 'Weiter')
    assert.deepEqual(d.notes(), ['notes start', 'notes pause'])
  })

  test('leaves the deck alone when the key is gone before the start has ended', async t => {
    const d = await deck(t, [session('shop')])
    d.put('behaviour.json', { vowen: { delay: 2000 } })
    await d.sees('r', /^Aufnahme$/)
    d.tap('r')
    await d.sees('r', /startet …/)
    await d.list(/shop/)
    await sleep(3500)
    assert.deepEqual(d.notes(), ['notes start'])
    assert.match(d.words('p0'), /^shop$/)
    assert.deepEqual(d.switches, ['answers'])
  })

  test('shows what happens in the app, opens no page by itself and closes it when the recording ends', async t => {
    const d = await deck(t, [])
    d.put('behaviour.json', { vowen: { stdout: 'not json' } })
    d.record()
    await d.sees('r', /^Aufnahme$/)
    await sleep(1300)
    assert.equal(d.words('r'), 'Aufnahme')
    assert.equal(d.complaints(), '')
    d.put('behaviour.json', {})
    d.record(65_000)
    await d.sees('r', /^● 1:0\d$/)
    const at = Date.now()
    d.record(65_000, { paused: true, pausedAt: at, pausedMs: 30_000 })
    await d.sees('r', /^0:3[45]$/)
    await sleep(1300)
    assert.match(d.words('r'), /^0:3[45]$/) // the time stands still
    d.put('vowen.json', {})
    await d.sees('r', /^Aufnahme$/)
    assert.deepEqual(d.switches, [])

    await d.open()
    d.record(5000, { paused: true, pausedAt: Date.now() })
    await d.sees('p3', /^Weiter$/)
    d.put('vowen.json', {})
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own'])
    await d.open()
    d.put('vowen.json', { down: true }) // the app has quit
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own', 'answers', 'own'])
    assert.deepEqual(d.notes(), [])
    assert.equal(d.complaints(), '')
  })

  test('pauses and resumes, one command at a time, and goes back while the recording goes on', async t => {
    const d = await deck(t, [])
    d.record(65_000)
    await d.sees('r', /1:0\d/)
    await d.press('r')
    await d.recording()
    d.tap('p3') // too soon after the page appeared
    d.tap('p4')
    await sleep(300)
    assert.deepEqual(d.notes(), [])
    assert.equal(d.words('p4'), 'Stopp')
    const shown = d.words('p5')
    assert.match(shown, /^1:\d\d Zurück$/)
    await until(() => d.words('p5') !== shown, 'the time to run')
    d.put('behaviour.json', { vowen: { delay: 1500 } })
    await d.press('p3')
    d.tap('p3') // while the command is under way
    d.tap('p4')
    await sleep(200)
    assert.equal(d.words('p4'), 'Stopp')
    await d.sees('p3', /^Weiter$/)
    assert.deepEqual(d.notes(), ['notes pause'])
    d.put('behaviour.json', {})
    await d.press('p3')
    await d.sees('p3', /^Pause$/)
    d.put('behaviour.json', { vowen: { delay: 2000 } })
    await d.press('p3')
    d.tap('p5') // always works
    await d.home()
    await d.sees('r', /^1:\d\d$/) // paused meanwhile
    d.put('behaviour.json', {})
    await sleep(1300)
    assert.deepEqual(d.switches, ['answers', 'own'])
    await d.press('r')
    await d.recording()
    assert.deepEqual(d.switches, ['answers', 'own', 'answers'])
    assert.deepEqual(d.notes(), ['notes pause', 'notes resume', 'notes pause'])
  })

  test('stops only on the second press of Stopp', async t => {
    const d = await deck(t, [])
    await d.open()
    await d.press('p4')
    await d.sees('p4', /Nochmal drücken/)
    await d.press('p3') // another press disarms
    await d.sees('p4', /^Stopp$/, 1000) // long before it expires
    await d.sees('p3', /^Weiter$/)
    await d.press('p4')
    await d.sees('p4', /Nochmal drücken/)
    await sleep(3200) // too late for the second press
    await d.sees('p4', /^Stopp$/)
    d.tap('p4')
    await d.sees('p4', /Nochmal drücken/)
    await sleep(200)
    assert.deepEqual(d.notes(), ['notes pause'])
    d.put('behaviour.json', { vowen: { delay: 1000 } })
    d.tap('p4') // at once: the second press is not delayed
    await d.sees('p4', /stoppt …/)
    d.tap('p4')
    d.tap('p3')
    await d.home()
    await d.sees('r', /^Aufnahme$/)
    assert.deepEqual(d.notes(), ['notes pause', 'notes stop'])
    assert.deepEqual(d.switches, ['answers', 'own'])
  })

  test('keeps the page usable when a stop fails or does not end the recording', async t => {
    const d = await deck(t, [])
    await d.open()
    const stop = async () => {
      await d.press('p4')
      await d.sees('p4', /Nochmal drücken/)
      d.tap('p4')
    }
    d.put('behaviour.json', { vowen: { exit: 1, keep: true, delay: 500 } })
    await stop()
    await d.sees('p4', /stoppt …/)
    await d.sees('p4', /^Stopp$/)
    d.put('behaviour.json', { vowen: { keep: true } }) // done, says Vowen, and records on
    await stop()
    await d.sees('p4', /stoppt …/)
    await sleep(3000)
    assert.match(d.words('p4'), /stoppt …/)
    await d.sees('p4', /^Stopp$/, 10_000)
    assert.deepEqual(d.switches, ['answers'])
    d.put('behaviour.json', {})
    await d.press('p3')
    await d.sees('p3', /^Weiter$/)
    assert.deepEqual(d.notes(), ['notes stop', 'notes stop', 'notes pause'])
  })

  test('opens Vowen instead of the page on other devices', async t => {
    const d = await deck(t, [], { type: 0 })
    await d.sees('r', /^Aufnahme$/)
    d.tap('r')
    await d.sees('r', /\d:\d\d/)
    await sleep(300)
    assert.deepEqual(d.log(), [['vowen', 'notes', 'start']])
    d.tap('r')
    await d.logged(2)
    assert.deepEqual(d.log()[1], ['open', '-b', 'com.vowen.app'])
    assert.deepEqual(d.switches, [])
  })

  test('mirrors the upper row, with its empty places, and keeps the usage fresh', async t => {
    const d = await deck(t, [], { own: [['key', 'u', 0], ['record', 'r', 2], ['team', 't', 4]] })
    d.snapshot(12)
    d.record()
    await d.sees('u', /Claude 12/)
    await d.sees('r', /\d:\d\d/)
    await d.press('r')
    await d.recording()
    await d.sees('p0', /Claude 12.*Codex/)
    await d.empty('p1')
    await d.sees('p2', /^● \d:\d\d$/)
    d.snapshot(34)
    await d.sees('p0', /Claude 34/)
    const asked = d.codex()
    await d.press('p0')
    await until(() => d.codex() > asked, 'Codex to be asked again')
    await d.press('p1')
    await sleep(300)
    assert.deepEqual(d.log(), [])
    assert.deepEqual(d.switches, ['answers'])
    await d.press('p2') // the record key works like Zurück
    await d.home()
    assert.deepEqual(d.notes(), [])
    assert.deepEqual(d.switches, ['answers', 'own'])
  })

  test('opens the pages of the upper keys and comes back from them to the recording page', async t => {
    const d = await deck(t, [session('shop')])
    d.project('blog', 1)
    await d.sees('t', /1 Session/)
    d.edit('Neu | ein neuer Text')
    await d.open()
    await d.sees('p0', /1 Session/)
    await d.sees('p2', /Neue Session/)
    await d.press('p1') // nobody asks
    await d.logged(1)
    assert.deepEqual(d.log(), [['open']])
    await d.recording()

    await d.press('p0')
    await d.sees('p0', /^shop$/)
    await d.press('p0')
    await d.sees('p0', /^Neu$/)
    d.tap('p5')
    await d.sees('p0', /^shop$/)
    d.tap('p5')
    await d.recording()

    await d.press('p2')
    await d.sees('p0', /blog/)
    d.tap('p5')
    await d.recording()
    await d.press('p2')
    await d.sees('p0', /blog/)
    await d.press('p0') // a started session
    await d.sees('p0', /läuft/)
    await d.recording()
    await d.sees('p0', /1 Session/)
    assert.equal(d.starts().length, 1)

    d.put('terminals.json', { terminals: [asking('shop', 1, 'Small')] })
    await d.sees('p1', /shop/)
    await d.press('p1')
    await d.sees('p0', /Small/)
    d.tap('p5')
    await d.recording()
    await d.press('p1')
    await d.sees('p0', /Small/)
    d.put('terminals.json', { terminals: [session('shop')] }) // the last question ends
    await d.recording()
    assert.deepEqual(d.switches, ['answers'])
  })

  test('ignores a second press on an upper key that would press the page it opened', async t => {
    const d = await deck(t, [asking('shop', 1, 'Small')])
    d.project('blog', 1)
    await d.open()
    await d.sees('p1', /shop/)
    await sleep(1300) // the question has been known for a while
    for (const [key, first] of [['p1', /Small/], ['p0', /^shop$/], ['p2', /blog/]]) {
      await d.press(key)
      await d.sees('p0', first)
      d.tap('p0') // at once
      await sleep(300)
      assert.match(d.words('p0'), first)
      assert.deepEqual(d.notes(), [])
      assert.deepEqual(d.log(), [])
      d.tap('p5')
      await d.recording()
    }
  })

  test('keeps the recording page whatever Herdr and its sessions do', async t => {
    const d = await deck(t, [session('shop')])
    await d.open()
    for (const state of [{ terminals: [asking('shop', 1, 'Small')] }, { terminals: [session('shop')] }, { terminals: [], down: true }]) {
      d.put('terminals.json', state)
      await sleep(1300) // one look at Herdr
      await d.recording()
      assert.deepEqual(d.switches, ['answers'])
    }
    await d.press('p3') // Vowen does not need Herdr
    await d.sees('p3', /^Weiter$/)
    d.put('terminals.json', { terminals: [session('shop')] })
    await d.sees('p0', /1 Session/)
    await d.press('p0')
    await d.sees('p0', /^shop$/)
    d.put('terminals.json', { terminals: [], down: true }) // the list gives up
    await d.recording()
    assert.deepEqual(d.switches, ['answers'])
  })

  test('leaves the open page when the recording ends meanwhile, and goes back to the own deck from it', async t => {
    const d = await deck(t, [session('shop')])
    await d.open()
    await d.press('p0')
    await d.sees('p0', /^shop$/)
    d.put('vowen.json', {})
    await sleep(2500) // two looks at Vowen
    assert.match(d.words('p0'), /^shop$/)
    assert.deepEqual(d.switches, ['answers'])
    d.tap('p5')
    await d.home()
    assert.deepEqual(d.switches, ['answers', 'own'])
  })

  test('forgets the recording page when the app switches the profile', async t => {
    const d = await deck(t, [])
    await d.open()
    d.leave()
    await d.home()
    await sleep(1300)
    d.put('vowen.json', {})
    await d.sees('r', /^Aufnahme$/)
    assert.deepEqual(d.switches, ['answers'])
    await d.open()
    assert.deepEqual(d.switches, ['answers', 'answers'])
  })
})
