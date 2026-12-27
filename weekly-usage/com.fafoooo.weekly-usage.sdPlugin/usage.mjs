// Pure part of the key: readings in, SVG out. A reading is { percent, resetsAt, at }, times in ms.

const WEEK_MINUTES = 10080
const STALE_MS = 30 * 60_000
const SAME_WINDOW_MS = 60 * 60_000

export function claudeReading(snapshot) {
  const week = snapshot?.seven_day
  return reading(week?.used_percentage, Date.parse(week?.resets_at), Date.parse(snapshot?.updated_at))
}

export function codexReading(result, now) {
  const limits = result?.rateLimits
  const week = [limits?.primary, limits?.secondary].find(w => w?.windowDurationMins === WEEK_MINUTES)
  return reading(week?.usedPercent, week?.resetsAt * 1000, now)
}

function reading(percent, resetsAt, at) {
  return [percent, resetsAt, at].every(Number.isFinite) ? { percent, resetsAt, at } : null
}

// Every open Claude session writes the snapshot, idle ones with an old value. Usage only grows
// within a window, so the higher value of the same window is the newer one.
export function newest(previous, next) {
  if (!next) return previous
  if (!previous || next.resetsAt > previous.resetsAt + SAME_WINDOW_MS) return next
  if (next.resetsAt < previous.resetsAt - SAME_WINDOW_MS) return previous
  return next.percent < previous.percent ? previous : next
}

export function keyImage({ claude, codex }, now) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
<rect width="144" height="144" fill="#000"/>
${row('Claude', '#e08a6a', claude, 0, now)}
${row('Codex', '#8ab4ff', codex, 70, now)}
</svg>`
}

function row(label, labelColor, value, y, now) {
  const known = value && value.resetsAt > now
  const percent = known ? Math.round(value.percent) : 0
  const stale = !known || now - value.at > STALE_MS
  const level = percent >= 90 ? '#ff453a' : percent >= 70 ? '#ffd60a' : '#34c759'
  const width = Math.min(percent, 100) * 1.3
  const font = 'font-family="Helvetica, Arial, sans-serif" font-weight="bold"'
  return `<text x="7" y="${y + 42}" ${font} font-size="16" fill="${labelColor}">${label}</text>
<text x="137" y="${y + 42}" ${font} font-size="32" text-anchor="end" fill="${stale ? '#8e8e93' : '#fff'}">${known ? `${percent}<tspan font-size="18">%</tspan>` : '–'}</text>
<rect x="7" y="${y + 51}" width="130" height="11" rx="5" fill="#3a3a3c"/>
<rect x="7" y="${y + 51}" width="${width}" height="11" rx="5" fill="${stale ? '#8e8e93' : level}"/>`
}
