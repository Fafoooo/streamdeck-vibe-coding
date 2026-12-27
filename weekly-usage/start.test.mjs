import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { projectsImage } from './com.fafoooo.weekly-usage.sdPlugin/start.mjs'

const file = name => new URL(`./com.fafoooo.weekly-usage.sdPlugin/${name}`, import.meta.url)

test('never gives two projects on a page the same color', () => {
  for (let page = 0; page < 50; page++) {
    const items = [0, 1, 2, 3, 4].map(i => ({ name: 'shop', folder: `/home/me/${page}/shop${i}` }))
    const pictures = items.map((_, slot) => projectsImage(slot, { items, page: 0, pages: 1 }, null, 0).replace(/<text[^>]*>[^<]*<\/text>/g, ''))
    assert.equal(new Set(pictures).size, 5, `page ${page}`)
  }
})

test('is an action of the plugin like the others', () => {
  const { Actions } = JSON.parse(readFileSync(file('manifest.json'), 'utf8'))
  const action = Actions.find(({ UUID }) => UUID === 'com.fafoooo.weekly-usage.start')
  assert.ok(action, 'no start action in manifest.json')
  assert.equal(action.Name, 'Neue Session')
  assert.equal(action.Icon, 'imgs/start')
  assert.deepEqual(action.States, [{ Image: 'imgs/start-key' }])
  assert.deepEqual(action.Controllers, ['Keypad'])
  assert.equal(action.UserTitleEnabled, false)
  assert.equal(action.PropertyInspectorPath, undefined)
  for (const name of ['imgs/start.svg', 'imgs/start-key.svg']) assert.ok(existsSync(file(name)), name)
})
