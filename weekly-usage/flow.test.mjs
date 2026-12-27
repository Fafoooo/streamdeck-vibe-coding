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

async function deck(t, terminals, { texts = TEXTS, type = 1 } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'deck-')))
  const bin = join(home, '.local/bin')
  mkdirSync(bin, { recursive: true })
  symlinkSync(process.execPath, join(bin, 'node')) // a shebang cannot hold a path with spaces
  writeFileSync(join(bin, 'hc'), `#!${bin}/node\n${HC}`)
  writeFileSync(join(bin, 'open'), '#!/bin/sh\necho \'["open"]\' >> "$HOME/log"\n') // never the real app
  writeFileSync(join(bin, 'herdr-app'), `#!${bin}/node\n${APP}`) // never the real one either
  for (const name of ['hc', 'open', 'herdr-app']) chmodSync(join(bin, name), 0o755)
  const put = (name, value) => {
    writeFileSync(join(home, `${name}.tmp`), JSON.stringify(value))
    renameSync(join(home, `${name}.tmp`), join(home, name))
  }
  put('terminals.json', { terminals })
  put('behaviour.json', {})

  const images = new Map() // context -> SVG on that key
  const switches = []
  const settings = []
  let stored = { texts }
  let socket, onPage = false, errors = ''

  const send = message => {
    const body = Buffer.from(JSON.stringify(message))
    socket.write(Buffer.concat([Buffer.from([0x81, 126, body.length >> 8, body.length & 255]), body]))
  }
  const where = (column, row) => ({ coordinates: { column, row }, settings: stored })
  const own = [['team', 't', 0], ['sessions', 's', 1], ['start', 'n', 2]]
  const page = PAGE.map(slot => ['page', `p${slot}`, slot])
  const show = (list, event) => {
    for (const [name, context, slot] of list) {
      if (event === 'willDisappear') images.delete(context)
      send({ event, action: `${UUID}.${name}`, context, device: 'D', payload: where(slot % 3, Math.floor(slot / 3)) })
    }
  }
  const receive = message => {
    if (message.event === 'registerPlugin') show(own, 'willAppear')
    if (message.event === 'setImage' && message.context.startsWith('p') === onPage) images.set(message.context, decodeURIComponent(message.payload.image)) // the app drops the rest
    if (message.event === 'setSettings') {
      settings.push(message)
      stored = message.payload
    }
    if (message.event === 'switchToProfile') {
      switches.push(message.payload.profile ?? 'own')
      if (Boolean(message.payload.profile) === onPage) return
      onPage = !onPage
      show(onPage ? own : page, 'willDisappear')
      show(onPage ? page : own, 'willAppear')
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
    put, switches, settings, words,
    image: context => images.get(context),
    errors: () => errors,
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
    home: () => until(() => !onPage && images.has('s'), () => `the own deck; ${dump()}`),
    // Presses at once. `press` first lets the plugin's settle time of 400 ms pass.
    tap: context => {
      const [name, , slot] = own.find(([, each]) => each === context) ?? ['page', context, Number(context[1])]
      send({ event: 'keyDown', action: `${UUID}.${name}`, context, device: 'D', payload: where(slot % 3, Math.floor(slot / 3)) })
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
})
