// Stream Deck entry file. Claude: snapshot file written by the claude-hud status line.
// Codex: `codex app-server`. Neither path touches a login token.
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeReading, codexReading, keyImage, newest } from './usage.mjs'

const SNAPSHOT = join(homedir(), '.claude/plugins/claude-hud/usage.json')
// The Stream Deck app starts plugins with a bare PATH.
const CODEX_PATH = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':')
const CLAUDE_EVERY_MS = 1000 // often enough to see the write of every open session
const CODEX_EVERY_MS = 5 * 60_000
const CODEX_TIMEOUT_MS = 20_000

const argument = name => process.argv[process.argv.indexOf(name) + 1]
const usage = { claude: null, codex: null }
const keys = new Map() // context -> image it shows

const socket = new WebSocket(`ws://127.0.0.1:${argument('-port')}`)
const send = message => socket.send(JSON.stringify(message))
socket.onopen = () => send({ event: argument('-registerEvent'), uuid: argument('-pluginUUID') })
socket.onclose = () => process.exit()
socket.onmessage = ({ data }) => {
  const { event, context } = JSON.parse(data)
  if (event === 'willDisappear') keys.delete(context)
  if (event === 'willAppear') keys.set(context, null)
  if (event === 'willAppear' || event === 'keyDown') {
    draw()
    refreshClaude()
    refreshCodex()
  }
}
setInterval(refreshClaude, CLAUDE_EVERY_MS)
setInterval(refreshCodex, CODEX_EVERY_MS)

function draw() {
  const image = `data:image/svg+xml,${encodeURIComponent(keyImage(usage, Date.now()))}`
  for (const [context, shown] of keys) {
    if (shown === image) continue
    send({ event: 'setImage', context, payload: { image, target: 0 } })
    keys.set(context, image)
  }
}

async function refreshClaude() {
  if (!keys.size) return
  try {
    usage.claude = newest(usage.claude, claudeReading(JSON.parse(await readFile(SNAPSHOT, 'utf8'))))
  } catch (error) {
    console.error('Claude snapshot:', error.message)
  }
  draw()
}

let codexRunning = false
async function refreshCodex() {
  if (!keys.size || codexRunning) return
  codexRunning = true
  try {
    usage.codex = codexReading(await readCodexLimits(), Date.now()) ?? usage.codex
  } catch (error) {
    console.error('Codex limits:', error.message)
  }
  codexRunning = false
  draw()
}

function readCodexLimits() {
  return new Promise((resolve, reject) => {
    const codex = spawn('codex', ['app-server'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: CODEX_TIMEOUT_MS,
      env: { ...process.env, PATH: CODEX_PATH },
    })
    const request = message => codex.stdin.write(`${JSON.stringify(message)}\n`)
    const answer = ({ id, result, error }) => {
      if (id === 1) {
        request({ method: 'initialized' })
        request({ id: 2, method: 'account/rateLimits/read' })
      }
      if (id === 2) {
        if (error) reject(new Error(error.message))
        else resolve(result)
        codex.kill()
      }
    }
    let buffer = ''
    codex.on('error', reject)
    codex.on('close', () => reject(new Error('codex app-server ended without an answer')))
    codex.stdin.on('error', reject)
    codex.stdout.on('data', chunk => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()
      try {
        for (const line of lines) answer(JSON.parse(line))
      } catch (error) {
        reject(error)
        codex.kill()
      }
    })
    request({ id: 1, method: 'initialize', params: { clientInfo: { name: 'streamdeck-usage', version: '1.0.0' } } })
  })
}
