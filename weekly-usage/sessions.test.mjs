import assert from 'node:assert/strict'
import { test } from 'node:test'
import { overview, pageImage, readMenu, sessionsImage } from './com.fafoooo.weekly-usage.sdPlugin/sessions.mjs'

const terminal = (status, extra) => ({ state: 'live', status, status_ms: 0, turn: 1, labels: { where: 'shop / 1' }, cwd: '/home/me/shop', ...extra })
const asks = terminal({ state: 'blocked', kind: 'question' })

const QUESTION = `
  Older output with a list
  1. not an option

  Ask  Size ✔   Time   Submit

  Which size should the
  new disk have?
  ❯ 1. Small
       Smaller disk
    2. Large            ┌──────┐
       Larger disk      │ 4 TB │
    3. Type something else

  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel`

const CHECKBOXES = `
  Which fruits?
  ❯ 1. [ ] Apple
           Apple
    2. [✔] Pear
           Pear
    3. [ ] Type something else
       Submit

  ↑/↓ to navigate · space to toggle · esc to cancel`

const APPROVAL = `
  Would you like to run the following command?

  Reason: a test

  $ touch ok.txt


› 1. Yes, proceed (y)
  2. Yes, and don't ask again for this command (p)
  3. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel`

const TRUST = `
 Trust this folder?

 /home/me/shop

 ❯ No, exit
   Yes, I trust this folder

 enter to confirm · esc to cancel`

test('sorts the sessions into asking, failed, working and unseen done', () => {
  const later = { ...asks, status_ms: 5 }
  const login = terminal({ state: 'blocked', kind: 'auth' })
  const error = terminal({ state: 'error' })
  const done = terminal({ state: 'done' }, { turn: 3, labels: { 'herdr.seen': '2' } })
  const seen = terminal({ state: 'done' }, { turn: 3, labels: { 'herdr.seen': '3' } })
  const working = terminal({ state: 'working' })
  const closed = terminal({ state: 'working' }, { state: 'exited' })
  assert.deepEqual(overview([later, asks, login, error, done, seen, working, closed, terminal(null)]), {
    asking: [asks, later], failed: [login, error], working: 1, done: 1,
  })
})

const menuOn = (screen, status) => {
  const { dialog, ...menu } = readMenu(screen, status)
  return menu
}

test('reads a question without the free text option', () => {
  assert.deepEqual(menuOn(QUESTION, { kind: 'question', msg: 'an earlier question' }), {
    question: 'Which size should the new disk have?',
    options: [{ label: 'Small', keys: ['1'] }, { label: 'Large', keys: ['2'] }],
  })
})

test('reads checkboxes and the way to the submit line', () => {
  const menu = menuOn(CHECKBOXES, { kind: 'question' })
  assert.deepEqual(menu, {
    question: 'Which fruits?',
    options: [{ label: 'Apple', keys: ['1'], checked: false }, { label: 'Pear', keys: ['2'], checked: true }],
    submit: ['down', 'down', 'down', 'enter'],
  })
  const onSubmit = CHECKBOXES.replace('❯ 1.', '  1.').replace('   Submit', ' ❯ Submit')
  assert.deepEqual(menuOn(onSubmit, { kind: 'question' }), { ...menu, submit: ['enter'] })
})

test('reads an approval and a menu without numbers', () => {
  assert.deepEqual(menuOn(APPROVAL, { kind: 'permission' }), {
    question: '$ touch ok.txt',
    options: [
      { label: 'Yes, proceed', keys: ['1'] },
      { label: "Yes, and don't ask again for this command", keys: ['2'] },
      { label: 'No, and tell Codex what to do differently', keys: ['3'] },
    ],
  })
  const options = first => [{ label: 'No, exit', keys: first[0] }, { label: 'Yes, I trust this folder', keys: first[1] }]
  const status = { kind: 'permission', msg: 'trust this folder' }
  assert.deepEqual(readMenu(TRUST, status).options, options([['enter'], ['down', 'enter']]))
  const second = TRUST.replace('❯ No', '  No').replace('  Yes', '❯ Yes')
  assert.deepEqual(readMenu(second, status).options, options([['up', 'enter'], ['enter']]))
})

test('keeps the labels in place when a description has numbers', () => {
  const screen = QUESTION.replace('Smaller disk', '2. drop everything')
  assert.deepEqual(menuOn(screen, { kind: 'question' }), menuOn(QUESTION, { kind: 'question' }))
})

test('gives no keys while the cursor is in the text field', () => {
  const typing = QUESTION.replace('❯ 1.', '  1.').replace('  3. Type something else', '❯ 3. my own words')
  assert.equal(readMenu(typing, { kind: 'question' }), null)
})

test('tells two approvals with the same message and options apart', () => {
  const status = { kind: 'permission', msg: 'approve a command' }
  assert.notDeepEqual(readMenu(APPROVAL, status), readMenu(APPROVAL.replace('touch', 'rm'), status))
})

test('finds no menu in a prompt or in old output', () => {
  assert.equal(readMenu('some text\n❯ 1. typed by hand\n  2. more', {}), null)
  assert.equal(readMenu('❯ 1. Explain what esc to cancel means', {}), null)
  assert.equal(readMenu(`${TRUST}\n\n❯ next prompt`, {}), null)
  assert.equal(readMenu('', {}), null)
})

test('draws the most urgent state on the sessions key', () => {
  const view = { asking: [], failed: [], working: 2, done: 1 }
  assert.match(sessionsImage(view, 0), /✓ 1.*2 aktiv/s)
  const failed = [terminal({ state: 'blocked', kind: 'auth' })]
  assert.match(sessionsImage({ ...view, failed }, 0), /Login.*shop/s)
  const image = sessionsImage({ ...view, failed, asking: [asks, asks] }, 0)
  assert.match(image, /\+1.*shop/s)
  assert.doesNotMatch(image, /Login/)
  assert.match(sessionsImage(null, 0), /kein Herdr/)
})

test('has the colors of the team list on the sessions key', () => {
  const calm = { asking: [], failed: [], working: 0, done: 0 }
  const back = (view, cheer) => sessionsImage({ ...calm, ...view }, 0, cheer).match(/<rect width="144" height="144" fill="(.*?)"/)[1]
  const RED = '#8a3333', GREEN = '#3b6551', YELLOW = '#9a7d22', GRAY = '#3a3d42'
  assert.equal(back({ asking: [asks], done: 1, working: 1 }), RED)
  assert.equal(back({ failed: [terminal({ state: 'error' })], done: 1, working: 1 }), RED)
  assert.equal(back({ done: 1, working: 1 }), GREEN)
  assert.equal(back({ working: 1 }), YELLOW)
  assert.equal(back({}), GRAY)
  assert.equal(back({ working: 1 }, true), GREEN)
})

test('draws options as escaped text that fits', () => {
  const menu = { question: 'Q', options: [{ label: `<b> & ${'long '.repeat(60)}`, keys: ['1'] }] }
  const image = pageImage(0, { session: asks, menu }, 0)
  assert.match(image, /&#60;b&#62; &#38; long/)
  assert.match(image, /…/)
  assert.doesNotMatch(pageImage(1, { session: asks, menu }, 0), /<text/)
  assert.match(pageImage(3, { session: { ...asks, labels: { where: 'my-production-api / 1' } }, menu }, 0), />my-producti/)
  assert.match(pageImage(4, { session: asks, menu }, 0), /Herdr/)
  assert.match(pageImage(4, { session: asks, menu: { ...menu, submit: ['enter'] } }, 0), /Senden/)
})

test('spreads the question over the free keys of the lower row', () => {
  const page = (count, question, more = 0) => {
    const menu = { question, options: Array.from({ length: count }, (_, i) => ({ label: `option${i}`, keys: [`${i + 1}`] })) }
    return [0, 1, 2, 3, 4, 5].map(slot =>
      [...pageImage(slot, { session: asks, menu }, more).matchAll(/<text[^>]*>([^<]+)/g)].map(([, text]) => text).join(' '))
  }
  const question = 'Which database should the shop use for orders?'
  const three = page(3, question, 1)
  assert.match(three.slice(3).join(' '), /^shop Which.* Herdr ↗ \+1 warten .*orders\? Zurück$/)
  assert.equal(three.slice(3).join(' ').replace(/^shop | Herdr ↗ \+1 warten| Zurück$/g, ''), question)
  const four = page(4, question)
  assert.equal(four[3], 'option3')
  assert.equal(four.slice(4).join(' ').replace(/^shop | Herdr ↗| Zurück$/g, ''), question)
  assert.match(page(5, question, 1)[5], /^mehr in Herdr/)
  assert.match(page(3, 'long '.repeat(90))[5], /…/)
})
