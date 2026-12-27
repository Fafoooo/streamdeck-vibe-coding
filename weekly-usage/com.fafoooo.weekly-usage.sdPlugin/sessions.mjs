// Pure part of the sessions key and its answer page: Herdr terminals and screens in, menus and SVG out.

const failed = ({ status }) => status.state === 'error' || status.kind === 'auth'
const asking = session => session.status.state === 'blocked' && !failed(session)
const working = ({ status }) => status.state === 'working'
export const liveSessions = terminals => terminals.filter(({ state, status }) => state === 'live' && status?.state)

// Herdr labels a terminal with the last turn that was looked at in the app.
export const unseen = ({ status, turn, labels }) => status.state === 'done' && turn > Number(labels?.['herdr.seen'])

export function mood(session) {
  if (failed(session)) return 'failed'
  if (asking(session)) return 'asking'
  return working(session) ? 'working' : 'resting'
}

export function overview(terminals) {
  const sessions = liveSessions(terminals).sort((a, b) => a.status_ms - b.status_ms)
  return {
    asking: sessions.filter(asking),
    failed: sessions.filter(failed),
    working: sessions.filter(working).length,
    done: sessions.filter(unseen).length,
  }
}

export const justFinished = (terminals, now) => liveSessions(terminals)
  .some(({ status, status_ms }) => status.state === 'done' && now - status_ms < 3000)

const CURSOR = /^\s*[❯›]\s+/
const NUMBERED = /^\s*(?:[❯›]\s+)?(\d)\.\s+(.+)$/
const SUBMIT = /^\s*(?:[❯›]\s+)?(?:Submit|Next)$/
const NEEDS_TYPING = /^(Type something|Tell Claude what)/
const RULER = /^\s*─{20}/

// The menu on a waiting session's screen: { question, options: [{ label, keys, checked? }], submit?, dialog },
// or null if there is none. `keys` are the key presses that choose the option, `dialog` is the text
// from its top line down to the last option.
export function readMenu(screen, { kind, msg } = {}) {
  const lines = screen.split('\n').map(line => line.trimEnd())
  const cursor = lines.findLastIndex(line => CURSOR.test(line))
  if (cursor < 0 || !lines.slice(cursor + 1).some(line => /esc to cancel/i.test(line))) return null

  const rows = numberedRows(lines, cursor) ?? plainRows(lines, cursor)
  if (!rows) return null
  const options = rows
    .map(({ text, keys }) => {
      const [, box, label] = text.match(/^(?:\[(.)\] )?(.*)$/)
      return { label: tidy(label), keys, ...(box && { checked: box !== ' ' }) }
    })
    .filter(({ label }) => !NEEDS_TYPING.test(label))
  const submit = lines.findIndex((line, i) => i > rows.at(-1).line && SUBMIT.test(line))
  const at = cursor === submit ? rows.length : rows.findIndex(({ line }) => line === cursor)
  // The last option of a question is a text field: a number pressed there would be typed into it.
  if (kind === 'question' && rows.length > 2 && at === rows.length - 1) return null
  const top = lines.slice(0, rows[0].line).findLastIndex(line => RULER.test(line))
  return {
    question: (kind !== 'question' && msg) || paragraphAbove(lines, rows[0].line),
    options,
    ...(submit > 0 && { submit: [...Array(rows.length - at).fill('down'), 'enter'] }),
    dialog: lines.slice(top < 0 ? Math.max(0, rows[0].line - 15) : top, rows.at(-1).line + 1).join('\n'),
  }
}

function numberedRows(lines, cursor) {
  const all = lines.flatMap((line, i) => {
    const match = line.match(NUMBERED)
    return match ? [{ line: i, column: line.search(/\d/), number: Number(match[1]), text: match[2], keys: [match[1]] }] : []
  })
  const start = SUBMIT.test(lines[cursor])
    ? all.findLastIndex(({ line }) => line < cursor)
    : all.findIndex(({ line }) => line === cursor)
  if (start < 0) return null
  const rows = [all[start]]
  const isNext = (row, number) => row.number === number && row.column === rows[0].column
  for (const row of all.slice(0, start).reverse()) if (isNext(row, rows[0].number - 1)) rows.unshift(row)
  for (const row of all.slice(start + 1)) if (isNext(row, rows.at(-1).number + 1)) rows.push(row)
  return rows
}

function plainRows(lines, cursor) {
  const indent = lines[cursor].match(CURSOR)[0].length
  const isRow = line => line?.search(/\S/) === indent
  let first = cursor
  let last = cursor
  while (isRow(lines[first - 1])) first--
  while (isRow(lines[last + 1])) last++
  if (first === last) return null
  return lines.slice(first, last + 1).map((line, i) => {
    const steps = first + i - cursor
    return {
      line: first + i,
      text: line.slice(indent),
      keys: [...Array(Math.abs(steps)).fill(steps < 0 ? 'up' : 'down'), 'enter'],
    }
  })
}

// Without the frame of a preview next to the options and without the shortcut Codex adds.
const tidy = label => label.replace(/\s{2,}[┌│├└╭╰].*$/, '').replace(/ \((?:[a-z]|esc)\)$/, '')

function paragraphAbove(lines, end) {
  const isText = line => /[^\s─]/.test(line)
  const last = lines.slice(0, end).findLastIndex(isText)
  let first = last
  while (first > 0 && isText(lines[first - 1])) first--
  return lines.slice(first, last + 1).map(line => line.trim()).join(' ')
}

export const project = ({ labels, cwd }) => labels?.where?.split(' / ')[0] ?? cwd.split('/').at(-1)

// --- Drawing ---------------------------------------------------------------------------------

const PIXEL = 6
const GROUND = 108 // y of the floor the creature stands on
export const COLORS = {
  fine: { back: '#3b6551', text: '#fff' },
  asking: { back: '#f3bd6c', text: '#2b1d0e' },
  failed: { back: '#8a3333', text: '#fff' },
  working: { back: '#9a7d22', text: '#fff' },
  resting: { back: '#3a3d42', text: '#fff' },
  offline: { back: '#48484a', text: '#fff' },
}
// Black pixels as [row, column, width] on the 16 × 10 grid of the creature.
const FACES = {
  fine: [[2, 2, 12], [3, 4, 3], [4, 4, 3], [3, 9, 3], [4, 9, 3]],
  asking: [[2, 3, 2], [3, 4, 2], [4, 5, 2], [5, 4, 2], [6, 3, 2], [2, 11, 2], [3, 10, 2], [4, 9, 2], [5, 10, 2], [6, 11, 2]],
  failed: [[4, 4, 2], [5, 3, 1], [4, 10, 2], [5, 12, 1]],
}

// One hop: crouch, stretch, fly, land. `legs` in pixels, `lift` above the ground in units of the jump height.
const HOP = [{ legs: 1, lift: 0 }, { legs: 3, lift: 0 }, { legs: 2, lift: 1 }, { legs: 2, lift: 0.4 }]
const HOPS = 4 // from one side of the key to the other
const WALK = 22 // furthest distance from the middle

// Hops to the right side of the key and back again. The creature only moves while it is in the air.
function hop(step, height) {
  const phase = step % HOP.length
  const hops = Math.floor(step / HOP.length) + [0, 0, 0.5, 1][phase]
  const way = hops % (2 * HOPS)
  const { legs, lift } = HOP[phase]
  return { x: WALK * (2 * Math.min(way, 2 * HOPS - way) / HOPS - 1), legs, lift: lift * height }
}

// view: result of overview(), or null while Herdr cannot be reached.
export function sessionsImage(view, frame, cheer = false) {
  if (!view) return key(COLORS.offline, creature('failed', { legs: 1 }) + caption('kein Herdr', COLORS.offline.text))
  const { asking, failed, working, done } = view
  const more = list => (list.length > 1 ? `+${list.length - 1}` : '')
  const slow = Math.floor(frame / 3)
  if (asking.length) {
    const arms = frame % 4 < 2 ? { left: 1, right: 5 } : { left: 5, right: 1 }
    return scene('asking', COLORS.failed, { ...hop(frame, 8), ...arms }, project(asking[0]), more(asking))
  }
  if (failed.length) {
    const glow = 0.05 * Math.abs(4 - (slow % 8))
    const light = `<rect width="144" height="144" fill="#ff6b5e" fill-opacity="${glow.toFixed(2)}"/>`
    const reason = failed[0].status.kind === 'auth' ? 'Login' : 'Fehler'
    return scene('failed', COLORS.failed, { ...hop(slow, 3), tear: slow % 6 }, project(failed[0]), `${reason} ${more(failed)}`, light)
  }
  const pose = cheer ? hop(frame, 28) : working ? hop(frame, 14) : hop(slow, 6)
  const colors = done || cheer ? COLORS.fine : working ? COLORS.working : COLORS.resting
  return scene('fine', colors, pose, working ? `${working} aktiv` : 'Pause', done ? `✓ ${done}` : '', cheer ? confetti(frame) : '')
}

const confetti = frame => ['#f7c948', '#ef7297', '#8fd6e8', '#b8dd79'].map((color, i) =>
  [0, 1, 2].map(n => `<rect x="${8 + (i * 43 + n * 24) % 126}" y="${(frame * 7 + i * 13 + n * 31) % 102}" width="6" height="6" fill="${color}"/>`).join('')
).join('')

function scene(face, colors, pose, text, top, light = '') {
  return key(colors, light + creature(face, pose) + label(top.trim(), 72, 24, 20, colors.text) + caption(text, colors.text))
}

function creature(face, { x = 0, lift = 0, legs = 2, left = 5, right = 5, tear }) {
  const pixels = runs => runs.map(([row, column, width, height = 1]) =>
    `M${column * PIXEL} ${row * PIXEL}h${width * PIXEL}v${height * PIXEL}h${-width * PIXEL}z`).join('')
  const body = [[0, 2, 12, 8], [left, 0, 2, 2], [right, 14, 2, 2], ...[3, 5, 10, 12].map(column => [8, column, 1, legs])]
  return `<rect x="${36 + x + lift / 2}" y="${GROUND}" width="${72 - lift}" height="4" fill="#000" fill-opacity="0.2"/>
<g transform="translate(${24 + x} ${GROUND - lift - (8 + legs) * PIXEL})"><path fill="#d97757" d="${pixels(body)}"/><path fill="#000" d="${pixels(FACES[face])}"/>
${tear === undefined ? '' : `<path fill="#9fd4ff" d="${pixels([[6 + tear / 2, 3, 1]])}"/>`}</g>`
}

const caption = (text, color) => fitted(text, { top: 114, height: 28, sizes: [22, 18, 15], color })

export const OPTION = '#2c2c2e'
const bar = (text, x = 72) => `<rect y="114" width="144" height="30" fill="#000" fill-opacity="0.8"/>${label(text, x, 136, 20, '#fff')}`

const BACK = `
...#.......
..##.......
.#########.
###########
.###.....##
..##.....##
...#.....##
.........##
...########
...#######.`

// Pixel art with its upper left corner at x, y.
export const icon = (art, x, y, size) => `<path fill="#fff" shape-rendering="crispEdges" d="${art.trim().split('\n').flatMap((row, i) =>
  [...row.matchAll(/#+/g)].map(({ 0: { length }, index }) =>
    `M${x + index * size} ${y + i * size}h${length * size}v${size}h${-length * size}z`)).join('')}"/>`

export const backBar = () => bar('Zurück', 85) + icon(BACK, 17, 119, 2)
export const backKey = () => key({ back: OPTION }, icon(BACK, 39, 34, 6) + label('Zurück', 72, 128, 20, '#fff'))

// ask: { session, menu } or null while there is nothing to show; slot: 0–5 from top left to bottom right.
// Answers from the first key on, the question across the rest of the lower row.
export function pageImage(slot, ask, more) {
  if (!ask) return slot === 5 ? backKey() : key({ back: '#000' }, '')
  const { session, menu } = ask
  const count = menu?.options.length ?? 0
  const first = count > 3 ? 4 : 3
  if (slot >= first) {
    const { text: color } = COLORS.asking
    const text = menu?.question || session.status.msg?.replace(/^answer: /, '') || 'Antwort in Herdr'
    const waiting = more > 0 ? `+${more} warten` : ''
    const head = { [first]: project(session), 5: count > 4 ? 'mehr in Herdr' : waiting }[slot] ?? ''
    const foot = { 4: bar(menu?.submit ? 'Senden ↵' : 'Herdr ↗'), 5: backBar() }[slot] ?? ''
    return key(COLORS.asking, fitted(head, { top: 2, height: 22, sizes: [17], color })
      + fitted(text, { top: 24, height: 90, sizes: [32, 28, 25, 22, 19], color, index: slot - first, count: 6 - first })
      + foot)
  }
  const option = menu?.options[slot]
  if (!option) return key({ back: '#000' }, '')
  const mark = option.checked === undefined ? '' : label(option.checked ? '✓' : '○', 72, 26, 22, '#fff')
  return key({ back: option.checked ? COLORS.fine.back : OPTION },
    mark + fitted(option.label, { top: mark ? 34 : 8, height: mark ? 102 : 128, sizes: [32, 26, 22, 18], color: '#fff' }))
}

export const key = ({ back }, content) => `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
<rect width="144" height="144" fill="${back}"/>${content}
</svg>`

export const label = (text, x, y, size, color) => text &&
  `<text x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-weight="bold" font-size="${size}" text-anchor="middle" fill="${color}">${escape(text)}</text>`

const escape = text => text.toWellFormed().replace(/[\x00-\x1f]/g, ' ').replace(/[&<>]/g, c => `&#${c.charCodeAt()};`)

// Text in the biggest size that fits the area, cut off with "…" if even the smallest does not.
// With `count` keys next to each other, the part of the text for the key at `index`.
export function fitted(text, { top, height, sizes, color, index = 0, count = 1 }) {
  for (const size of sizes) {
    const perLine = Math.floor(134 / (size * 0.58))
    const lineHeight = size * 1.12
    const room = Math.floor(height / lineHeight) * count
    const isLast = size === sizes.at(-1)
    let lines = wrap(text, perLine, isLast, room > 1)
    if (!isLast && (lines.length > room || lines.some(line => line.length > perLine))) continue
    if (lines.length > room) lines = [...lines.slice(0, room - 1), `${lines[room - 1].slice(0, perLine - 1)}…`]
    const each = Math.ceil(lines.length / count)
    const start = top + (height - each * lineHeight) / 2 + size * 0.86
    return lines.slice(index * each, (index + 1) * each).map((line, i) => label(line, 72, Math.round(start + i * lineHeight), size, color)).join('')
  }
}

function wrap(text, perLine, breakWords, atHyphens) {
  const lines = ['']
  const hyphen = atHyphens ? `.{1,${perLine - 1}}[-_]|` : ''
  for (const word of text.split(/\s+/)) {
    // The whole rest if it fits, else up to a hyphen, else wherever the line ends.
    const pieces = breakWords ? word.match(new RegExp(`.{1,${perLine}}$|${hyphen}.{1,${perLine}}`, 'gu')) ?? [] : [word]
    for (const piece of pieces) {
      const joined = lines.at(-1) ? `${lines.at(-1)} ${piece}` : piece
      if (joined.length <= perLine) lines[lines.length - 1] = joined
      else if (lines.at(-1)) lines.push(piece)
      else lines[0] = piece
    }
  }
  return lines
}
