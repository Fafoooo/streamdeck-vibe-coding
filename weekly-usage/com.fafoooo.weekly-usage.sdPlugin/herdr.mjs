// Connection to Herdr: one `hc connect` process that speaks JSON-RPC, one message per line.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const TIMEOUT_MS = 10_000

let connection = null
let lastId = 0

// Starts the process on the first request and again after it has ended.
export function herdr(method, params, env) {
  connection ??= connect(env)
  const { hc, pending } = connection
  return new Promise((resolve, reject) => {
    const id = ++lastId
    const timer = setTimeout(() => hc.kill('SIGKILL'), TIMEOUT_MS)
    pending.set(id, ({ result, error }) => {
      clearTimeout(timer)
      pending.delete(id)
      if (error) reject(new Error(error.message))
      else resolve(result)
    })
    hc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
}

function connect(env) {
  const pending = new Map()
  const hc = spawn('hc', ['connect'], { stdio: ['pipe', 'pipe', 'ignore'], env })
  const end = error => {
    if (connection?.hc === hc) connection = null
    for (const answer of pending.values()) answer({ error })
  }
  hc.on('error', end)
  hc.on('close', () => end(new Error('hc connect ended')))
  hc.stdin.on('error', end)
  createInterface({ input: hc.stdout }).on('line', line => {
    try {
      const message = JSON.parse(line)
      pending.get(message.id)?.(message)
    } catch {
      hc.kill('SIGKILL') // for example half a line from a process that was ended
    }
  })
  return { hc, pending }
}
