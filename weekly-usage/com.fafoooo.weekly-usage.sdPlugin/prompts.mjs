// Pure part of the key that pastes ready-made prompts: the default prompts, SVG out.
import { figure, WIDTH } from './figures.mjs'
import { backKey, COLORS, fitted, key, label, OPTION } from './sessions.mjs'
import { arrow } from './team.mjs'

export const PROMPT_TEXTS = `Commit & Push | committe alles, was zu dieser Aufgabe gehört, und push es
PR Feedback | schau dir das ganze offene Feedback im Pull Request an und prüf bei jedem Punkt, ob er Sinn macht. Was Sinn macht, baust du ein und pushst es in denselben Branch. Beim Rest antwortest du kurz, warum nicht.
Nach main | merge es nach main, sobald die Pipeline grün ist
Nach dev | merge es nach dev und prüf dort, ob alles läuft
PR öffnen | push den Branch und öffne einen Pull Request
Alles testen | teste alles im Browser wie ein echter Nutzer und sag mir, was nicht geht
Alles beheben | behebe alle Fehler, die du gefunden hast, und teste danach nochmal
Review | lass die Änderungen von einem anderen Modell prüfen und zeig mir nur echte Fehler
Lokal starten | starte es lokal und öffne es im Browser
Issues zeigen | zeig mir die offenen Issues, das Wichtigste zuerst, einfach erklärt
Als Issue | leg alles, was noch offen ist, als Issue an`

const LINES = [44, 32, 40]
const TYPED = 9 // pixels per frame

// The creature says a prompt, which types itself into its speech bubble.
export function promptsKeyImage(frame) {
  const t = frame % 24
  let left = t * TYPED
  const lines = LINES.map((length, i) => {
    const width = Math.max(0, Math.min(length, left))
    left -= length
    return `<rect x="80" y="${24 + i * 11}" width="${width}" height="5" fill="#35306b"/>`
  })
  const pose = { hands: left < 0 ? t % 2 : 0, step: frame }
  return key({ back: '#443d80' },
    `<path fill="#fff" shape-rendering="crispEdges" d="M76 14h52v4h4v44h-4v4h-40v4h-4v4h-4v4h-4v-12h-4v-48h4z"/>${lines.join('')}`
    + `<g transform="translate(${44 - WIDTH / 2 * 0.78} 108) scale(0.78)">${figure('wizard', pose)}</g>`
    + label('Prompts', 72, 133, 20, '#fff'))
}

const STATES = {
  busy: ['fügt ein …', { back: OPTION, text: '#fff' }],
  ok: ['✓ eingefügt', COLORS.fine],
  failed: ['nicht eingefügt', COLORS.failed],
}

// contents: a page of entries { label, text }; pasted: { entry, state } or null.
export function promptsImage(slot, { items, page, pages }, pasted) {
  if (slot === 5) return backKey()
  if (pages > 1 && (slot === 3 || slot === 4)) return arrow(slot, page, pages)
  const entry = items[slot]
  if (!entry) return key({ back: '#000' }, '')
  if (pasted?.entry === entry) {
    const [text, colors] = STATES[pasted.state]
    return key(colors, label(text, 72, 80, 18, colors.text))
  }
  return key({ back: OPTION }, fitted(entry.label, { top: 8, height: 128, sizes: [32, 26, 22, 20, 18], color: '#fff' }))
}
