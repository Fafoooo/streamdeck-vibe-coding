import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PROMPT_TEXTS } from './com.fafoooo.weekly-usage.sdPlugin/prompts.mjs'
import { readTexts } from './com.fafoooo.weekly-usage.sdPlugin/team.mjs'

const file = name => new URL(`./com.fafoooo.weekly-usage.sdPlugin/${name}`, import.meta.url)

test('has a label and a text for every default prompt, also when the field is empty', () => {
  const prompts = readTexts('', PROMPT_TEXTS)
  assert.equal(prompts.length, 11)
  for (const { label, text, confirm } of prompts) {
    assert.notEqual(label, text)
    assert.equal(confirm, false)
  }
})

test('is an action of the plugin like the others', () => {
  const { Actions } = JSON.parse(readFileSync(file('manifest.json'), 'utf8'))
  const action = Actions.find(({ UUID }) => UUID === 'com.fafoooo.weekly-usage.prompts')
  assert.ok(action, 'no prompts action in manifest.json')
  assert.equal(action.Name, 'Prompts')
  assert.deepEqual(action.States, [{ Image: 'imgs/prompts-key' }])
  assert.equal(action.PropertyInspectorPath, 'ui/texts.html')
  for (const name of ['imgs/prompts.svg', 'imgs/prompts-key.svg', 'ui/texts.html', 'paste.js']) assert.ok(existsSync(file(name)), name)
})
