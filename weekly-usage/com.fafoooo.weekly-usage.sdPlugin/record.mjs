// Pure part of the key that records a conversation with Vowen: what Vowen reports in, SVG out.
import { figure, WIDTH } from './figures.mjs'
import { backBar, COLORS, icon, key, label, OPTION } from './sessions.mjs'

const PAUSE = Array(9).fill('###..###').join('\n')
const STOP = Array(9).fill('#########').join('\n')
const PLAY = `
##.......
####.....
######...
########.
#########
########.
######...
####.....
##.......`
const LIVE = { back: '#a32f35' }
const LEVELS = [14, 34, 22, 40, 26, 10, 30, 18]

// note: the recording as Vowen reports it, { startedAt, paused, pausedAt, pausedMs }.
export function elapsed({ startedAt, pausedAt, pausedMs }, now) {
  const seconds = Math.max(0, Math.floor(((pausedAt ?? now) - startedAt - pausedMs) / 1000))
  const two = number => String(number).padStart(2, '0')
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`
}

const listener = (pose, x, ground, scale) =>
  `<g transform="translate(${x - WIDTH / 2 * scale} ${ground}) scale(${scale})">${figure('headphones', pose)}</g>`

// The creature with its headphones on and the level of the sound next to it.
function studio({ paused }, ground, frame) {
  const pose = paused ? { eyes: 'closed', stretch: -1 } : { hands: Math.floor(frame / 4) % 2, step: frame }
  const levels = [0, 1, 2, 3].map(i => {
    const height = paused ? 5 : LEVELS[(frame + i * 3) % LEVELS.length]
    return `<rect x="${106 + i * 8}" y="${ground - 34 - height / 2}" width="5" height="${height}" fill="${paused ? '#aaa' : '#fff'}"/>`
  })
  return listener(pose, 56, ground, 0.8) + levels.join('')
}

// starting: 'busy', 'failed' or null.
export function recordImage(note, starting, frame, now) {
  if (note) {
    return key(note.paused ? COLORS.resting : LIVE,
      studio(note, 100, frame) + label(`${note.paused ? '' : '● '}${elapsed(note, now)}`, 72, 131, 22, '#fff'))
  }
  const [text, colors] = {
    busy: ['startet …', { back: OPTION }],
    failed: ['nicht gestartet', COLORS.failed],
  }[starting] ?? ['Aufnahme', { back: '#4a2d4d' }]
  return key(colors, listener({ step: frame }, 62, 104, 0.92) + '<circle cx="118" cy="28" r="13" fill="#e5484d"/>'
    + label(text, 72, 131, starting ? 18 : 20, '#fff'))
}

// The lower row while Vowen records. armed: Stopp was pressed once; stopping: it was pressed twice.
export function recordingImage(slot, note, { armed, stopping }, frame, now) {
  if (slot === 3) {
    return note.paused
      ? key(COLORS.fine, icon(PLAY, 48, 30, 6) + label('Weiter', 72, 128, 20, '#fff'))
      : key({ back: OPTION }, icon(PAUSE, 48, 30, 6) + label('Pause', 72, 128, 20, '#fff'))
  }
  if (slot === 4) {
    if (stopping) return key({ back: OPTION }, label('stoppt …', 72, 80, 20, '#fff'))
    return armed
      ? key(COLORS.asking, icon(STOP, 45, 30, 6).replace('#fff', '#e5484d') + label('Nochmal drücken', 72, 128, 15, COLORS.asking.text))
      : key({ back: OPTION }, icon(STOP, 45, 30, 6).replace('#fff', '#e5484d') + label('Stopp', 72, 128, 20, '#fff'))
  }
  return key(note.paused ? COLORS.resting : LIVE,
    label(elapsed(note, now), 72, 24, 22, '#fff') + studio(note, 109, frame) + backBar())
}
