import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { elapsed } from './com.fafoooo.weekly-usage.sdPlugin/record.mjs'

const file = name => new URL(`./com.fafoooo.weekly-usage.sdPlugin/${name}`, import.meta.url)
const note = extra => ({ startedAt: 1_000_000, paused: false, pausedAt: null, pausedMs: 0, ...extra })
const after = seconds => 1_000_000 + seconds * 1000

test('counts the running time without the pauses', () => {
  assert.equal(elapsed(note(), after(0)), '0:00')
  assert.equal(elapsed(note(), after(65.9)), '1:05')
  assert.equal(elapsed(note(), after(59 * 60 + 59)), '59:59')
  assert.equal(elapsed(note(), after(3600 + 2 * 60 + 3)), '1:02:03')
  assert.equal(elapsed(note({ pausedMs: 30_000 }), after(90)), '1:00') // a pause that ended
  assert.equal(elapsed(note({ paused: true, pausedAt: after(100), pausedMs: 30_000 }), after(500)), '1:10') // one under way
  assert.equal(elapsed(note(), after(-2)), '0:00')
})

test('is an action of the plugin like the others', () => {
  const { Actions } = JSON.parse(readFileSync(file('manifest.json'), 'utf8'))
  const action = Actions.find(({ UUID }) => UUID === 'com.fafoooo.weekly-usage.record')
  assert.ok(action, 'no record action in manifest.json')
  assert.equal(action.Name, 'Aufnahme')
  assert.ok(action.Tooltip)
  assert.equal(action.Icon, 'imgs/record')
  assert.deepEqual(action.States, [{ Image: 'imgs/record-key' }])
  assert.deepEqual(action.Controllers, ['Keypad'])
  assert.equal(action.UserTitleEnabled, false)
  assert.equal(action.PropertyInspectorPath, undefined)
  for (const name of ['imgs/record.svg', 'imgs/record-key.svg']) assert.ok(existsSync(file(name)), name)
})
