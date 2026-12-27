// The projects Claude Code worked in last, taken from its transcripts.
import { open, readFile, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

const MOST = 12
const HEAD_BYTES = 200_000 // transcripts can be 100 MB, the folder is near the start

export async function recentProjects(home) {
  const root = join(home, '.claude/projects')
  const stores = await readdir(root).catch(() => [])
  const logs = await Promise.all(stores.map(store => newestLog(join(root, store)).catch(() => null)))
  const folders = new Set()
  for (const { file } of logs.filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    const folder = await projectOf(file, home).catch(() => null)
    if (folder) folders.add(folder)
    if (folders.size === MOST) break
  }
  return [...folders].map(folder => ({ name: basename(folder), folder }))
}

async function newestLog(store) {
  let newest = null
  for (const entry of await readdir(store, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
    const file = join(store, entry.name)
    const { mtimeMs } = await stat(file)
    if (!newest || mtimeMs > newest.mtimeMs) newest = { file, mtimeMs }
  }
  return newest
}

async function projectOf(file, home) {
  const cwd = await firstCwd(file)
  if (!cwd) return null
  // The folder itself may be gone, for example a removed worktree; its project counts.
  const folder = await rootOf(cwd, home)
  // Outside of home the path starts with "..", so it counts as hidden too.
  const hidden = relative(home, folder).split(sep).some(part => !part || part.startsWith('.'))
  return !hidden && (await stat(folder)).isDirectory() ? folder : null
}

async function firstCwd(file) {
  const handle = await open(file)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
    // Not line by line: the limit can cut a record short after its cwd.
    const match = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead))
    return match && JSON.parse(match[1])
  } finally {
    await handle.close()
  }
}

// The repository around a folder; for a worktree its main checkout.
async function rootOf(folder, home) {
  for (let parent = folder; parent !== home && parent !== dirname(parent); parent = dirname(parent)) {
    const git = join(parent, '.git')
    const found = await stat(git).catch(() => null)
    if (found?.isDirectory()) return parent
    if (!found) continue
    const main = /^gitdir: (.+)\/\.git\/worktrees\/[^/]+$/m.exec(await readFile(git, 'utf8'))
    return main ? resolve(parent, main[1]) : parent
  }
  return folder
}
