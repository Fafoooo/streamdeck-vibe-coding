import { figure, WIDTH } from './figures.mjs'
import { backKey, COLORS, fitted, icon, key, label, OPTION } from './sessions.mjs'
import { arrow } from './team.mjs'

const PLUS = `
..##..
..##..
######
######
..##..
..##..`
const YELLOW = ['#b98428', '#dca640']
// Back and front of the folders.
const TINTS = [
  ['#a87420', '#c08a30'], ['#35648f', '#4a80b0'], ['#3c7551', '#4f9068'], ['#93486a', '#b05f84'],
  ['#6a50a0', '#8468bc'], ['#9c4d32', '#b86546'], ['#2f7676', '#419090'], ['#5e636c', '#7a808a'],
]
// A color per project, never the same one twice on a page.
function tints(items) {
  const used = new Set()
  for (const { folder } of items) {
    let i = [...folder].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 9973, 0) % TINTS.length
    while (used.has(i)) i = (i + 1) % TINTS.length
    used.add(i)
  }
  return [...used].map(i => TINTS[i])
}

// 16 × 12 pixels with the upper left corner at x = 32, y; `inside` looks out between back and front.
function folder([back, front], y, inside = '') {
  const part = (column, row, width, height, fill) =>
    `<rect x="${32 + column * 5}" y="${y + row * 5}" width="${width * 5}" height="${height * 5}" fill="${fill}" shape-rendering="crispEdges"/>`
  return part(1, 0, 5, 1, back) + part(0, 1, 7, 1, back) + part(0, 2, 16, 9, back) + inside
    + part(0, 4, 16, 7, front) + part(1, 11, 14, 1, front)
}

const RISE = [0, 0, 6, 16, 24, 28, 28, 28, 28, 28, 28, 28, 24, 16, 6, 0]

// The creature comes out of the folder, waves and goes back in.
function pilot(frame, ground) {
  const t = frame % RISE.length
  const pose = { hands: RISE[t] === 28 ? Math.floor(t / 2) % 2 : 0, eyes: t === 8 ? 'closed' : 'open', step: frame }
  return `<g transform="translate(${72 - WIDTH * 0.34} ${ground - RISE[t]}) scale(0.68)">${figure('propeller', pose)}</g>`
}

export const startImage = frame => key({ back: '#2d4a6b' },
  folder(YELLOW, 52, pilot(frame, 108)) + icon(PLUS, 60, 78, 4) + label('Neue Session', 72, 133, 20, '#fff'))

const STATES = {
  busy: ['startet …', { back: OPTION }],
  ok: ['läuft', COLORS.fine],
  failed: ['nicht gestartet', COLORS.failed],
}

// contents: a page of projects { name, folder }; starting: { project, state } or null.
export function projectsImage(slot, { items, page, pages }, starting, frame) {
  if (slot === 5) return backKey()
  if (pages > 1 && (slot === 3 || slot === 4)) return arrow(slot, page, pages)
  const project = items[slot]
  if (!project) return key({ back: '#000' }, '')
  const tint = tints(items)[slot]
  if (starting?.project.folder === project.folder) {
    const [text, colors] = STATES[starting.state]
    return key(colors, folder(tint, 52, pilot(frame, 108)) + label(text, 72, 133, 18, '#fff'))
  }
  return key({ back: OPTION }, folder(tint, 18) + label([...project.name][0].toUpperCase(), 72, 69, 30, '#fff')
    + fitted(project.name, { top: 84, height: 56, sizes: [24, 20, 17], color: '#fff' }))
}
