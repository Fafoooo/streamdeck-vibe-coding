import { isDeepStrictEqual } from 'node:util'
import { costumes, figure, WIDTH } from './figures.mjs'
import { backBar, backKey, COLORS, fitted, icon, key, label, liveSessions, mood, OPTION, project, unseen } from './sessions.mjs'

export const TEXTS = `Weiter | mach weiter, wo du aufgehört hast
Stand | gib mir eine kurze Zusammenfassung, wo wir stehen
Nächstes | was würdest du als Nächstes machen?
Was fehlt | was fehlt jetzt noch?
Passt | ja, passt so, mach das
Erklären | erklär mir das kürzer und einfacher
Prüfen | schau nochmal drüber, ob alles stimmt
! Push & Merge | push es und merge es nach main`

export function readTexts(source) {
  const entries = (typeof source === 'string' ? source : '').split('\n').flatMap(line => {
    const trimmed = line.trim()
    const confirm = trimmed.startsWith('!')
    const words = confirm ? trimmed.slice(1) : trimmed
    const separator = words.indexOf('|')
    const name = (separator < 0 ? words : words.slice(0, separator)).trim()
    const text = separator < 0 ? '' : words.slice(separator + 1).trim()
    return name || text ? [{ label: name || text, text: text || name, confirm }] : []
  })
  return entries.length ? entries : readTexts(TEXTS)
}

export function roster(terminals, worn) {
  const sessions = liveSessions(terminals).sort((a, b) => a.created_ms - b.created_ms)
  const addresses = new Set(sessions.map(({ address }) => address))
  for (const address of worn.keys()) if (!addresses.has(address)) worn.delete(address)
  const counts = new Map(costumes.map(costume => [costume, 0]))
  for (const costume of worn.values()) counts.set(costume, counts.get(costume) + 1)

  const names = sessions.map(project)
  return sessions.map((session, i) => {
    const { address } = session
    if (!worn.has(address)) {
      const costume = costumes.reduce((least, next) => counts.get(next) < counts.get(least) ? next : least)
      worn.set(address, costume)
      counts.set(costume, counts.get(costume) + 1)
    }
    const number = session.labels?.where?.match(/ \/ (\d+)$/)?.[1]
    const name = number && names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? `${names[i]} ${number}` : names[i]
    return { address, name, costume: worn.get(address), mood: unseen(session) ? 'done' : mood(session), session }
  })
}

export function ranked(crew) {
  const priority = { asking: 0, failed: 1, done: 2, working: 3, resting: 4 } // like Herdr
  return crew.toSorted((a, b) => priority[a.mood] - priority[b.mood] || b.session.status_ms - a.session.status_ms)
}

export function pageOf(items, page) {
  if (items.length <= 5) return { items, page: 0, pages: 1 }
  const pages = Math.ceil(items.length / 3)
  page = (page % pages + pages) % pages
  return { items: items.slice(page * 3, page * 3 + 3), page, pages }
}

export function listPage(crew, page) {
  const result = pageOf(ranked(crew), page)
  const taken = new Set(result.items.map(({ costume }) => costume))
  const shown = new Set()
  const items = result.items.map(member => {
    if (shown.has(member.costume)) {
      const costume = costumes.find(name => !taken.has(name))
      taken.add(costume)
      return { ...member, costume }
    }
    shown.add(member.costume)
    return member
  })
  return { ...result, items }
}

const STOP = { label: 'Stopp', stop: true }
export const textsPage = (texts, page) => pageOf([...texts, STOP], page)

const GROUND = 102
const TEAM_COLOR = { back: '#2b3a4d', text: '#fff' }
const MOODS = {
  asking: COLORS.failed, failed: COLORS.failed, done: COLORS.fine,
  working: { back: '#9a7d22', text: '#fff' }, resting: { back: '#3a3d42', text: '#fff' },
}
const BLACK = { back: '#000' }
const HOP = [
  { stretch: -1 }, { stretch: 1 }, { lift: 7, hands: 1 }, { lift: 3, hands: 1 },
]

function teamPose(frame) {
  const t = frame % 32
  const eyes = t < 18 || t >= 30 ? 'closed' : t < 20 || t >= 28 ? 'half' : 'open'
  return { eyes, stretch: breathe(t), z: t < 18 ? t : -1 }
}

const breathe = frame => Math.floor(frame / 8) % 2 ? 0 : -1

function work(frame, slot) {
  const t = frame + slot
  return { ...HOP[t % 4], x: [0, 3, 6, 3, 0, -3, -6, -3][Math.floor(t / 4) % 8] }
}

function rest(frame, slot) {
  const t = (frame + slot * 5) % 32
  return { eyes: t < 26 ? 'closed' : t < 27 || t === 31 ? 'half' : 'open', stretch: breathe(t) }
}

function ask(frame) {
  const hands = Math.floor(frame / 2) % 2
  return { eyes: 'asking', hands, x: hands ? 2 : -2 }
}

const sad = frame => ({ eyes: 'sad', stretch: breathe(frame) })
const wave = frame => ({ hands: Math.floor(frame / 4) % 2, stretch: breathe(frame) })
const POSES = { asking: ask, failed: sad, done: wave, working: work, resting: rest }

function creature(costume, { x = 0, lift = 0, ...pose }, frame, ground = GROUND, scale = 1) {
  const feet = ground - lift * scale
  return `<rect x="${72 + (x - 36 + lift / 2) * scale}" y="${ground}" width="${(72 - lift) * scale}" height="${4 * scale}" fill="#000" fill-opacity="0.2"/>
<g transform="translate(${72 + (x - WIDTH / 2) * scale} ${feet}) scale(${scale})">${figure(costume, { ...pose, step: Math.floor(frame / 4) })}</g>`
}

const sleeping = z => [0, 9].map(offset => {
  const u = (z + offset) % 18
  return `<g opacity="${1 - u / 20}">${label('z', 112 + u / 3, 50 - u * 1.8, 12 + u / 2, '#cfe2f5')}</g>`
}).join('')

export function teamImage(crew, frame) {
  const colors = crew === null ? COLORS.offline : TEAM_COLOR
  const count = crew?.length
  const caption = count === undefined ? 'kein Herdr' : count === 0 ? 'keine Session' : count === 1 ? '1 Session' : `${count} Sessions`
  const { z, ...pose } = teamPose(frame)
  return key(colors, creature('beanie', pose, frame) + (z >= 0 ? sleeping(z) : '') + label(caption, 72, 131, 20, colors.text))
}

const LEFT = `
....##
...###
..###.
.###..
###...
.###..
..###.
...###
....##`
const RIGHT = LEFT.replace(/.+/g, row => [...row].reverse().join(''))

// Below the arrow a square per page, the current one white.
function arrow(slot, page, pages) {
  const step = Math.min(20, 132 / pages)
  const squares = Array.from({ length: pages }, (_, i) =>
    `<rect x="${72 + (i - pages / 2 + 0.2) * step}" y="112" width="${step * 0.6}" height="${step * 0.6}" fill="${i === page ? '#fff' : '#6b6b70'}"/>`)
  return key({ back: OPTION }, icon(slot === 3 ? LEFT : RIGHT, 54, 36, 6) + squares.join(''))
}

export function listImage(slot, { items, page, pages }, frame) {
  if (slot === 5) return backKey()
  if (pages > 1 && (slot === 3 || slot === 4)) return arrow(slot, page, pages)
  const member = items[slot]
  if (!member) return key(BLACK, '')
  const colors = MOODS[member.mood]
  const pose = POSES[member.mood](frame, slot)
  return key(colors, creature(member.costume, pose, frame)
    + (member.mood === 'done' ? label('✓', 14, 24, 20, colors.text) : '')
    + fitted(member.name, { top: 107, height: 37, sizes: [22, 18, 16], color: colors.text }))
}

const SENT = {
  busy: ['sende …', 'stoppe …'],
  ok: ['✓ gesendet', '✓ gestoppt', COLORS.fine],
  failed: ['nicht gesendet', 'läuft noch', COLORS.failed],
}

export function textsImage(slot, { items, page, pages }, { member, armed, sent }, frame) {
  if (slot === 5) {
    const colors = MOODS[member.mood]
    return key(colors, fitted(member.name, { top: 0, height: 40, sizes: [22, 18], color: colors.text })
      + creature(member.costume, POSES[member.mood](frame, slot), frame, 109, 0.7) + backBar())
  }
  if (pages > 1 && (slot === 3 || slot === 4)) return arrow(slot, page, pages)
  const entry = items[slot]
  if (!entry) return key(BLACK, '')
  const colors = entry.stop
    ? member.mood === 'working' ? COLORS.failed : { back: '#000', text: '#999' }
    : entry === armed ? COLORS.asking : { back: OPTION, text: '#fff' }
  if (isDeepStrictEqual(sent?.entry, entry)) {
    const [text, stop, feedback = colors] = SENT[sent.state]
    return key(feedback, label(entry.stop ? stop : text, 72, 80, 18, feedback.text))
  }
  const hint = entry === armed ? 'Nochmal drücken' : entry.confirm ? '2× drücken' : ''
  return key(colors, fitted(entry.label, { top: 8, height: hint ? 102 : 128, sizes: [32, 26, 22, 18], color: colors.text })
    + label(hint, 72, 128, 15, colors.text))
}
