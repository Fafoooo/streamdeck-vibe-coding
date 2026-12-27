import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costumes } from './com.fafoooo.weekly-usage.sdPlugin/figures.mjs'
import { justFinished, overview, sessionsImage } from './com.fafoooo.weekly-usage.sdPlugin/sessions.mjs'
import { TEXTS, listImage, listPage, pageOf, ranked, readTexts, roster, teamImage, textsImage, textsPage } from './com.fafoooo.weekly-usage.sdPlugin/team.mjs'

const session = (n, extra) => ({
  address: `a${n}`, state: 'live', status: { state: 'working' }, status_ms: n, created_ms: n, turn: 1,
  labels: { where: `shop${n} / 1` }, cwd: `/home/me/shop${n}`, ...extra,
})
const sessions = count => Array.from({ length: count }, (_, i) => session(i + 1))
const at = (n, where) => session(n, { labels: { where } })

const texts = svg => [...svg.matchAll(/<text[^>]*>([^<]*)</g)]
  .map(([, text]) => text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
const words = svg => texts(svg).join(' ')
const back = svg => svg.match(/<rect[^>]*width="144" height="144"[^>]*fill="([^"]+)"/)[1]
const GREEN = '#3b6551', RESTING = '#3a3d42', YELLOW = '#9a7d22', ORANGE = '#f3bd6c', RED = '#8a3333', OFFLINE = '#48484a', OPTION = '#2c2c2e', BLACK = '#000'

const entry = (label, text = label, confirm = false) => ({ label, text, confirm })
const DEFAULTS = [
  entry('Weiter', 'mach weiter, wo du aufgehört hast'),
  entry('Stand', 'gib mir eine kurze Zusammenfassung, wo wir stehen'),
  entry('Nächstes', 'was würdest du als Nächstes machen?'),
  entry('Was fehlt', 'was fehlt jetzt noch?'),
  entry('Passt', 'ja, passt so, mach das'),
  entry('Erklären', 'erklär mir das kürzer und einfacher'),
  entry('Prüfen', 'schau nochmal drüber, ob alles stimmt'),
  entry('Push & Merge', 'push es und merge es nach main', true),
]

test('has the default texts', () => {
  assert.deepEqual(readTexts(TEXTS), DEFAULTS)
})

test('reads one key per line', () => {
  assert.deepEqual(readTexts('\r\n  Hallo |  sag hallo | dann tschüss \r\n\n!Weg| alles weg\n! Nur so\nAllein |\n| rechts\n!\n|\n'), [
    entry('Hallo', 'sag hallo | dann tschüss'),
    entry('Weg', 'alles weg', true),
    entry('Nur so', 'Nur so', true),
    entry('Allein'),
    entry('rechts'),
  ])
})

test('falls back to the default texts', () => {
  for (const source of [undefined, null, 7, '', '  \n \n', '!\n|']) assert.deepEqual(readTexts(source), DEFAULTS, JSON.stringify(source))
})

test('takes the live sessions with a status, oldest first', () => {
  const list = [at(3, 'blog / 1'), session(4, { state: 'exited' }), session(5, { status: null }), at(1, 'shop / 1')]
  const crew = roster(list, new Map())
  assert.deepEqual(crew.map(({ address, name }) => [address, name]), [['a1', 'shop'], ['a3', 'blog']])
  assert.equal(crew[0].session, list[3])
})

test('gives every session a mood, unseen results their own', () => {
  const statuses = [{ state: 'error' }, { state: 'blocked', kind: 'auth' }, { state: 'blocked', kind: 'question' }, { state: 'working' }, { state: 'done' }, { state: 'idle' }]
  const crew = roster(statuses.map((status, i) => session(i + 1, { status })), new Map())
  assert.deepEqual(crew.map(member => member.mood), ['failed', 'failed', 'asking', 'working', 'resting', 'resting'])
  const done = (n, seen) => session(n, { status: { state: 'done' }, turn: 3, labels: { where: 'shop / 1', 'herdr.seen': seen } })
  assert.deepEqual(roster([done(1, '2'), done(2, '3'), session(3, { turn: 9 })], new Map()).map(member => member.mood), ['done', 'resting', 'working'])
})

test('numbers only the sessions that share a project', () => {
  const crew = roster([at(1, 'shop / 1'), at(2, 'shop / 2'), at(3, 'blog / 1'), session(4, { labels: {}, cwd: '/home/me/shop' })], new Map())
  assert.deepEqual(crew.map(member => member.name), ['shop 1', 'shop 2', 'blog', 'shop'])
})

test('dresses up to 16 sessions differently and keeps their costumes', () => {
  const worn = new Map()
  const all = sessions(16)
  const first = roster(all, worn).map(member => member.costume)
  assert.deepEqual(first, costumes)
  const without = all.filter((_, i) => i !== 4)
  assert.deepEqual(roster(without, worn).map(member => member.costume), costumes.filter((_, i) => i !== 4))
  assert.deepEqual([...worn.keys()].sort(), without.map(({ address }) => address).sort())
  assert.equal(roster([...without, session(17)], worn).at(-1).costume, costumes[4])
  assert.equal(roster([...without, session(17), session(18)], worn).at(-1).costume, costumes[0])
})

test('lists asking first, then failed, finished, working and resting, the latest first', () => {
  const status = [{ state: 'working' }, { state: 'blocked', kind: 'question' }, { state: 'error' }, { state: 'done' }, { state: 'blocked', kind: 'permission' }, { state: 'blocked', kind: 'auth' }]
  const finished = session(7, { status: { state: 'done' }, turn: 2, labels: { where: 'shop / 1', 'herdr.seen': '1' } })
  const crew = roster([...status.map((each, i) => session(i + 1, { status: each })), session(8), finished], new Map())
  assert.deepEqual(ranked(crew).map(({ address }) => address), ['a5', 'a2', 'a6', 'a3', 'a7', 'a8', 'a1', 'a4'])
})

test('shows five on one page and three per page beyond that', () => {
  assert.deepEqual(pageOf([1, 2, 3, 4, 5], 0), { items: [1, 2, 3, 4, 5], page: 0, pages: 1 })
  const seven = [1, 2, 3, 4, 5, 6, 7]
  assert.deepEqual(pageOf(seven.slice(0, 6), 1), { items: [4, 5, 6], page: 1, pages: 2 })
  assert.deepEqual(pageOf(seven, -1), { items: [7], page: 2, pages: 3 })
  assert.deepEqual(pageOf(seven, 3), { items: [1, 2, 3], page: 0, pages: 3 })
})

test('never shows a costume twice on one page', () => {
  const crew = roster(sessions(40), new Map())
  crew.sort((a, b) => costumes.indexOf(a.costume) - costumes.indexOf(b.costume))
  crew.forEach(({ session }, i) => { session.status_ms = -i }) // the same costumes next to each other in the list
  const alike = crew.map(member => member.address)
  const before = crew.map(member => member.costume)
  for (let page = 0; page < 14; page++) {
    const { items } = listPage(crew, page)
    assert.equal(new Set(items.map(member => member.costume)).size, items.length, `page ${page}`)
    assert.deepEqual(items.map(member => member.address), alike.slice(page * 3, page * 3 + 3))
  }
  assert.deepEqual(crew.map(member => member.costume), before)
})

test('puts Stopp after the texts', () => {
  assert.deepEqual(textsPage(DEFAULTS, -1), { items: [DEFAULTS[6], DEFAULTS[7], { label: 'Stopp', stop: true }], page: 2, pages: 3 })
  assert.equal(textsPage(DEFAULTS.slice(0, 4), 0).items.length, 5)
})

test('counts the sessions on the team key', () => {
  const show = count => teamImage(roster(sessions(count), new Map()), 0)
  assert.match(words(show(12)), /12 Sessions/)
  assert.match(words(show(1)), /1 Session(?!s)/)
  assert.match(words(show(0)), /keine Session/)
  assert.equal(back(show(1)), '#2b3a4d')
  assert.match(words(teamImage(null, 0)), /kein Herdr/)
  assert.equal(back(teamImage(null, 0)), OFFLINE)
})

test('draws the list with a session per key and the way back', () => {
  const statuses = [{ state: 'working' }, { state: 'idle' }, { state: 'blocked' }, { state: 'error' }]
  const items = roster(statuses.map((status, i) => session(i + 1, { status })), new Map())
  const key = slot => listImage(slot, { items, page: 0, pages: 1 }, 0)
  assert.deepEqual([0, 1, 2, 3].map(slot => back(key(slot))), [YELLOW, RESTING, RED, RED])
  assert.deepEqual([0, 1, 2, 3].map(slot => words(key(slot))), ['shop1', 'shop2', 'shop3', 'shop4'])
  assert.doesNotMatch(key(4), /<text/)
  assert.equal(back(key(4)), BLACK)
  assert.equal(back(key(5)), OPTION)
  assert.equal(words(key(5)), 'Zurück')
  assert.match(key(5), /<path/)
  const [unseen] = roster([session(1, { status: { state: 'done' }, turn: 2, labels: { where: 'shop / 1', 'herdr.seen': '1' } })], new Map())
  const finished = listImage(0, { items: [unseen], page: 0, pages: 1 }, 0)
  assert.match(words(finished), /✓/)
  assert.equal(back(finished), GREEN)
})

const place = svg => [...svg.matchAll(/<rect x="([^"]+)" y="112" width="([^"]+)"[^>]*fill="([^"]+)"/g)]
  .map(([, x, width, color]) => ({ x: Number(x), end: Number(x) + Number(width), here: color === '#fff' }))

test('draws the arrows with a square per page, the current one white', () => {
  const page = { items: roster(sessions(1), new Map()), page: 1, pages: 4 }
  const [left, right] = [3, 4].map(slot => listImage(slot, page, 0))
  assert.notEqual(left, right)
  for (const arrow of [left, right]) assert.deepEqual(place(arrow).map(({ here }) => here), [false, true, false, false])
  const many = place(listImage(3, { ...page, page: 13, pages: 14 }, 0))
  assert.ok(many.length === 14 && many[0].x >= 0 && many[13].end <= 144)
  for (const slot of [1, 2]) assert.doesNotMatch(listImage(slot, page, 0), /<text/)
})

test('fits and escapes the names', () => {
  const show = where => listImage(0, { items: roster([at(1, `${where} / 1`)], new Map()), page: 0, pages: 1 }, 0)
  const two = texts(show('online shop backend'))
  assert.ok(two.length >= 2, two.join('|'))
  assert.equal(two.join(' '), 'online shop backend')
  assert.deepEqual(texts(show('online-shop-backend')), ['online-shop-', 'backend'])
  assert.match(words(show('shop'.repeat(30))), /…/)
  assert.equal(words(show('<a&"b>')), '<a&"b>')
  assert.doesNotMatch(show('<a&"b>'), /<a&/)
})

const member = (state = 'idle') => roster([session(1, { status: { state }, labels: { where: 'blog / 1' } })], new Map())[0]
const textsKey = (slot, state = {}, source = DEFAULTS, page = 0) =>
  textsImage(slot, textsPage(source, page), { member: member(), armed: null, sent: null, ...state }, 0)

test('draws the texts, the arrows and the session', () => {
  assert.deepEqual([0, 1, 2].map(slot => words(textsKey(slot))), ['Weiter', 'Stand', 'Nächstes'])
  assert.equal(back(textsKey(0)), OPTION)
  for (const slot of [3, 4]) assert.deepEqual(place(textsKey(slot)).map(({ here }) => here), [true, false, false])
  assert.match(words(textsKey(5)), /blog.*Zurück/)
  assert.equal(back(textsKey(5)), RESTING)
  assert.equal(back(textsKey(5, { member: member('blocked') })), RED)
  assert.match(words(textsKey(1, {}, DEFAULTS, 2)), /Push & Merge.*2× drücken/)
  assert.doesNotMatch(words(textsKey(0, {}, DEFAULTS, 2)), /2×/)
  assert.doesNotMatch(textsKey(1, {}, DEFAULTS.slice(0, 6), 2), /<text/)
})

test('draws Stopp red only while the session works', () => {
  const stop = state => textsKey(2, { member: member(state) }, DEFAULTS, 2)
  assert.equal(words(stop('working')), 'Stopp')
  assert.equal(back(stop('working')), RED)
  assert.equal(back(stop('idle')), BLACK)
  assert.doesNotMatch(stop('idle'), /<text[^>]*fill="#(fff|ffffff)"/)
})

test('draws the second press and the result on the key that was pressed', () => {
  const { items } = textsPage(DEFAULTS, 2)
  const armed = textsKey(1, { armed: items[1] }, DEFAULTS, 2)
  assert.match(words(armed), /Nochmal drücken/)
  assert.equal(back(armed), ORANGE)
  const sent = (slot, state) => textsKey(slot, { member: member('working'), sent: { entry: items[slot], state } }, DEFAULTS, 2)
  assert.match(words(sent(0, 'busy')), /sende …/)
  assert.match(words(sent(2, 'busy')), /stoppe …/)
  for (const [slot, state, text, color] of [[0, 'ok', '✓ gesendet', GREEN], [2, 'ok', '✓ gestoppt', GREEN], [0, 'failed', 'nicht gesendet', RED], [2, 'failed', 'läuft noch', RED]]) {
    assert.equal(words(sent(slot, state)), text)
    assert.equal(back(sent(slot, state)), color)
  }
  assert.equal(words(textsKey(1, { sent: { entry: items[0], state: 'ok' } }, DEFAULTS, 2)), words(textsKey(1, {}, DEFAULTS, 2)))
})

const NOW = 1_800_000_000_000
const finished = (ago, state = 'done') => session(1, { status: { state }, status_ms: NOW - ago })
const fills = svg => new Set([...svg.matchAll(/fill="([^"]+)"/g)].map(([, color]) => color))
const newColors = (svg, plain) => [...fills(svg)].filter(color => !fills(plain).has(color))

test('notices a session that has just finished', () => {
  assert.equal(justFinished([session(2), finished(0)], NOW), true)
  assert.equal(justFinished([finished(2999)], NOW), true)
  assert.equal(justFinished([finished(3000)], NOW), false)
  assert.equal(justFinished([finished(0, 'working')], NOW), false)
  assert.equal(justFinished([], NOW), false)
})

test('rains confetti only when there is something to cheer', () => {
  const view = overview([finished(0)])
  for (const frame of [0, 1, 5, 17]) {
    const plain = sessionsImage(view, frame)
    const cheer = sessionsImage(view, frame, true)
    assert.equal(sessionsImage(view, frame, false), plain)
    assert.equal(sessionsImage(view, frame, true), cheer)
    assert.ok(newColors(cheer, plain).length >= 4, `frame ${frame}: ${newColors(cheer, plain)}`)
    assert.match(cheer, /width="6" height="6"|h6v6h-6z/)
    assert.deepEqual(texts(cheer), texts(plain))
  }
})

test('rains no confetti while something asks or has failed', () => {
  for (const status of [{ state: 'blocked', kind: 'question' }, { state: 'error' }]) {
    const terminals = [finished(0), session(2, { status })]
    const view = overview(terminals)
    assert.equal(sessionsImage(view, 1, justFinished(terminals, NOW)), sessionsImage(view, 1))
  }
})
