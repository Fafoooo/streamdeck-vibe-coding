import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { recentProjects } from './com.fafoooo.weekly-usage.sdPlugin/projects.mjs'

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'projects-')))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const home = join(base, 'home')
  mkdirSync(home)
  const write = (path, text) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return path
  }
  const dir = path => {
    mkdirSync(join(home, path), { recursive: true })
    return join(home, path)
  }
  let count = 0
  const record = (text, minutes, { store = `p${count++}`, name = 'a.jsonl' } = {}) => {
    const file = write(join(home, '.claude/projects', store, name), text)
    const when = new Date(Date.now() - minutes * 60_000)
    utimesSync(file, when, when)
  }
  const used = (folder, minutes, options) => record(`${JSON.stringify({ type: 'user', cwd: folder })}\n`, minutes, options)
  const repo = path => {
    dir(join(path, '.git'))
    return join(home, path)
  }
  const found = async () => (await recentProjects(home)).map(({ folder }) => folder)
  return { base, home, write, dir, repo, record, used, found }
}

test('is empty without .claude/projects', async t => {
  assert.deepEqual(await recentProjects(fixture(t).home), [])
})

test('lists name and folder, the most recently used first', async t => {
  const f = fixture(t)
  const [shop, blog, docs] = ['code/shop', 'code/blog', 'docs'].map(f.repo)
  f.used(blog, 20)
  f.used(docs, 30)
  f.used(shop, 10)
  assert.deepEqual(await recentProjects(f.home), [{ name: 'shop', folder: shop }, { name: 'blog', folder: blog }, { name: 'docs', folder: docs }])
})

test('stops at twelve', async t => {
  const f = fixture(t)
  const folders = Array.from({ length: 14 }, (_, i) => f.repo(`code/shop${i}`))
  for (const i of [13, 0, 7, 1, 12, 2, 11, 3, 10, 4, 9, 5, 8, 6]) f.used(folders[i], i + 1)
  assert.deepEqual(await f.found(), folders.slice(0, 12))
})

test('takes the newest jsonl of a folder and the first cwd in it', async t => {
  const f = fixture(t)
  const [shop, blog, docs] = ['shop', 'blog', 'docs'].map(f.repo)
  f.used(blog, 50, { store: 'one', name: 'old.jsonl' })
  const line = value => `${JSON.stringify(value)}\n`
  f.record(line({ type: 'summary', text: 'x'.repeat(150_000) }) + line({ cwd: shop }) + line({ cwd: blog }), 10, { store: 'one', name: 'new.jsonl' })
  f.used(docs, 1, { store: 'one', name: 'notes.txt' })
  assert.deepEqual(await f.found(), [shop])
})

test('takes the repository of a subfolder, but not one at home', async t => {
  const f = fixture(t)
  f.repo('') // a home folder under git
  const shop = f.repo('code/shop')
  f.used(f.dir('code/shop/src/cart'), 1)
  const blog = f.dir('code/blog')
  f.used(blog, 2)
  assert.deepEqual(await f.found(), [shop, blog])
})

test('takes the main checkout for a worktree', async t => {
  const f = fixture(t)
  const shop = f.repo('code/shop')
  f.dir('code/shop/.git/worktrees/cart')
  f.write(join(f.home, 'code/shop-cart/.git'), `gitdir: ${shop}/.git/worktrees/cart\n`)
  f.used(f.dir('code/shop-cart/src'), 1)
  assert.deepEqual(await recentProjects(f.home), [{ name: 'shop', folder: shop }])
})

test('takes the main checkout also for a worktree in a hidden folder', async t => {
  const f = fixture(t)
  const shop = f.repo('shop')
  f.write(join(f.home, 'shop/.claude/worktrees/cart/.git'), `gitdir: ${shop}/.git/worktrees/cart\n`)
  f.used(join(f.home, 'shop/.claude/worktrees/cart'), 1)
  assert.deepEqual(await f.found(), [shop])
})

test('counts a removed subfolder or worktree for its repository', async t => {
  const f = fixture(t)
  const [shop, blog] = ['shop', 'blog'].map(f.repo)
  f.used(join(blog, 'src/old'), 1)
  f.used(join(shop, '.claude/worktrees/cart'), 2)
  assert.deepEqual(await f.found(), [blog, shop])
})

test('takes a submodule as its own project', async t => {
  const f = fixture(t)
  f.repo('shop')
  f.write(join(f.home, 'shop/theme/.git'), 'gitdir: ../.git/modules/theme\n')
  f.used(f.dir('shop/theme/src'), 1)
  assert.deepEqual(await recentProjects(f.home), [{ name: 'theme', folder: join(f.home, 'shop/theme') }])
  f.write(join(f.home, 'cart/theme/.git'), `gitdir: ${f.home}/shop/.git/worktrees/cart/modules/theme\n`) // in a worktree
  f.used(join(f.home, 'cart/theme'), 2)
  assert.deepEqual(await f.found(), [join(f.home, 'shop/theme'), join(f.home, 'cart/theme')])
})

test('leaves out home, outsiders, hidden and missing folders', async t => {
  const f = fixture(t)
  const shop = f.repo('shop')
  mkdirSync(join(f.base, 'outside'))
  mkdirSync(join(f.base, 'home-2'))
  const folders = [f.home, join(f.base, 'outside'), join(f.base, 'home-2'), f.dir('.claude/x'), f.dir('code/.cache/blog'), join(f.home, 'gone'), shop]
  folders.forEach((folder, i) => f.used(folder, i))
  assert.deepEqual(await f.found(), [shop])
})

test('skips what has no jsonl, no cwd or cannot be read', async t => {
  const f = fixture(t)
  const shop = f.repo('shop')
  f.used(shop, 9)
  f.record('{"type":"summary"}\n', 1)
  f.record('\0\0 not json {', 2)
  f.record('', 3)
  f.used(shop, 4, { name: 'notes.txt' })
  f.dir('.claude/projects/empty')
  f.dir('.claude/projects/odd/a.jsonl') // a folder where a file belongs
  f.write(join(f.home, '.claude/projects/stray'), 'not a folder')
  assert.deepEqual(await f.found(), [shop])
})

test('lists a project once, with its newest use', async t => {
  const f = fixture(t)
  const [shop, blog] = ['shop', 'blog'].map(f.repo)
  f.used(shop, 30)
  f.used(blog, 5)
  f.used(f.dir('shop/src'), 1)
  assert.deepEqual(await f.found(), [shop, blog])
})
