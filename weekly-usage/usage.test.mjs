import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeReading, codexReading, keyImage, newest } from './com.fafoooo.weekly-usage.sdPlugin/usage.mjs'

const now = Date.parse('2026-12-27T12:00:00Z')
const reset = now + 3 * 86_400_000
const value = (percent, extra) => ({ percent, resetsAt: reset, at: now, ...extra })

test('reads the weekly window of both sources', () => {
  const snapshot = {
    updated_at: new Date(now).toISOString(),
    five_hour: { used_percentage: 99, resets_at: null },
    seven_day: { used_percentage: 42, resets_at: new Date(reset).toISOString() },
  }
  assert.deepEqual(claudeReading(snapshot), value(42))
  const week = { usedPercent: 7, windowDurationMins: 10080, resetsAt: reset / 1000 }
  const hours = { usedPercent: 99, windowDurationMins: 300, resetsAt: reset / 1000 }
  assert.deepEqual(codexReading({ rateLimits: { primary: week, secondary: null } }, now), value(7))
  assert.deepEqual(codexReading({ rateLimits: { primary: hours, secondary: week } }, now), value(7))
})

test('a missing window is no reading', () => {
  assert.equal(claudeReading({ updated_at: new Date(now).toISOString(), seven_day: { used_percentage: null, resets_at: null } }), null)
  assert.equal(codexReading({ rateLimits: { primary: null, secondary: null } }, now), null)
})

test('an idle session cannot lower the value, a new window can', () => {
  assert.deepEqual(newest(value(42), value(30, { at: now + 1 })), value(42))
  assert.equal(newest(value(42), value(43)).percent, 43)
  assert.equal(newest(value(42), value(1, { resetsAt: reset + 7 * 86_400_000 })).percent, 1)
  assert.equal(newest(value(1), value(90, { resetsAt: reset - 7 * 86_400_000 })).percent, 1)
  assert.equal(newest(value(42), null).percent, 42)
})

test('draws Claude above Codex and hides an expired value', () => {
  const image = keyImage({ claude: value(42), codex: value(95) }, now)
  assert.ok(image.indexOf('Claude') < image.indexOf('Codex'))
  assert.match(image, />42<[\s\S]*#34c759[\s\S]*>95<[\s\S]*#ff453a/)
  const expired = keyImage({ claude: value(42, { resetsAt: now - 1 }), codex: null }, now)
  assert.doesNotMatch(expired, /%/)
})

test('greys out an old value', () => {
  const image = keyImage({ claude: value(42, { at: now - 3_600_000 }), codex: null }, now)
  assert.doesNotMatch(image, /#34c759/)
})
