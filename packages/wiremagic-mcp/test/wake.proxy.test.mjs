import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createProxy } from '../src/proxy.mjs'
import { createUpstream } from '../src/upstream.mjs'
import { startFakeApp } from './fakeApp.mjs'

const TOKEN = 'SENTINELTOKEN_abcdefghijklmnopqrstuvwxyz012'
const catalog = JSON.parse(readFileSync(new URL('../catalog/catalog.json', import.meta.url), 'utf8'))
const WAKE = { connectMs: 400, listProbeMs: 300, callMs: 5_000, closeMs: 300, wakePollMs: 50 }

const textOf = (result) => result.content.map((item) => item.text ?? '').join('\n')

/** A free local port with nothing listening on it. */
async function closedPort() {
  const app = await startFakeApp({ token: TOKEN })
  const { port } = app
  await app.close()
  return port
}

async function connectClient({ port, waker, timeouts = WAKE }) {
  const env = { WIREMAGIC_MCP_URL: `http://127.0.0.1:${port}/mcp`, WIREMAGIC_MCP_TOKEN: TOKEN }
  const proxy = createProxy({ env, catalog, version: '0.0.0-test', stderr: { write() {} }, timeouts, waker })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await proxy.connect(serverTransport)
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await client.connect(clientTransport)
  return {
    client,
    async close() {
      await client.close()
      await proxy.close()
    }
  }
}

/** A waker that starts a fake app on `port` when asked. */
function fakeWaker(port) {
  const waker = {
    launches: 0,
    app: null,
    launch() {
      waker.launches += 1
      void startFakeApp({ token: TOKEN, port }).then((app) => {
        waker.app = app
      })
      return true
    }
  }
  return waker
}

test('wakes a closed app once and runs the call exactly once', async () => {
  const port = await closedPort()
  const waker = fakeWaker(port)
  const session = await connectClient({ port, waker })
  try {
    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.notEqual(result.isError, true)
    assert.equal(waker.launches, 1)
    assert.deepEqual(waker.app.state.calls, ['wiremagic_get_project_state'])
  } finally {
    await session.close()
    await waker.app?.close()
  }
})

test('a session opened before the app quit wakes it on the next call, once', async () => {
  const first = await startFakeApp({ token: TOKEN })
  const waker = fakeWaker(first.port)
  const session = await connectClient({ port: first.port, waker })
  try {
    await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    await first.close()

    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.notEqual(result.isError, true)
    assert.equal(waker.launches, 1)
    assert.deepEqual(waker.app.state.calls, ['wiremagic_get_project_state'])
  } finally {
    await session.close()
    await waker.app?.close()
  }
})

test('listing tools never wakes the app', async () => {
  const port = await closedPort()
  const waker = fakeWaker(port)
  const session = await connectClient({ port, waker })
  try {
    const { tools } = await session.client.listTools()
    assert.equal(tools.length, catalog.tools.length)
    assert.equal(waker.launches, 0)
  } finally {
    await session.close()
  }
})

test('without a waker (npx) a closed app is reported and never launched', async () => {
  const port = await closedPort()
  const session = await connectClient({ port, waker: null })
  try {
    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.equal(result.isError, true)
    assert.match(textOf(result), /^\[WM_APP_NOT_RUNNING\]/)
  } finally {
    await session.close()
  }
})

test('a listening endpoint that answers with garbage is never treated as closed', async () => {
  const server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('not json'))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const waker = fakeWaker(port)
  const session = await connectClient({ port, waker })
  try {
    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.equal(result.isError, true)
    assert.equal(waker.launches, 0)
  } finally {
    await session.close()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('gives up at the deadline with nothing sent when the woken app never answers', async () => {
  const port = await closedPort()
  const waker = { launches: 0, launch() { waker.launches += 1; return true } }
  const session = await connectClient({ port, waker, timeouts: { ...WAKE, callMs: 600 } })
  try {
    const result = await session.client.callTool({ name: 'wiremagic_create_controls', arguments: {} })
    assert.equal(result.isError, true)
    assert.match(textOf(result), /^\[WM_APP_WAKE_TIMEOUT\]/)
    assert.match(textOf(result), /not sent and the canvas is unchanged/)
    assert.equal(waker.launches, 1)
  } finally {
    await session.close()
  }
})

/** A waker whose app comes up only when the test says so. */
function heldWaker(port) {
  const waker = {
    launches: 0,
    app: null,
    launch() {
      waker.launches += 1
      return true
    },
    async start() {
      waker.app = await startFakeApp({ token: TOKEN, port })
    }
  }
  return waker
}

test('of two calls waiting for the woken app, one that expired is never sent and the other runs once', async () => {
  const port = await closedPort()
  const waker = heldWaker(port)
  const session = await connectClient({ port, waker, timeouts: { ...WAKE, callMs: 900 } })
  try {
    const first = session.client.callTool({ name: 'wiremagic_create_controls', arguments: {} })
    await new Promise((resolve) => setTimeout(resolve, 500))
    const second = session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    // The first call's time runs out at 900 ms; the app comes up at about 1 s, within the second's.
    assert.match(textOf(await first), /^\[WM_APP_WAKE_TIMEOUT\]/)
    await waker.start()
    const surviving = await second
    assert.equal(surviving.isError, undefined)
    assert.deepEqual(waker.app.state.calls, ['wiremagic_get_project_state'])
  } finally {
    await session.close()
    await waker.app?.close()
  }
})

test('of two calls waiting for the woken app, one the client cancelled is never sent', async () => {
  const port = await closedPort()
  const waker = heldWaker(port)
  const session = await connectClient({ port, waker })
  try {
    const cancel = new AbortController()
    const first = session.client
      .callTool({ name: 'wiremagic_create_controls', arguments: {} }, undefined, { signal: cancel.signal })
      .catch(() => null)
    const second = session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    await new Promise((resolve) => setTimeout(resolve, 200))
    cancel.abort()
    await first
    await new Promise((resolve) => setTimeout(resolve, 100))
    await waker.start()
    await second
    assert.deepEqual(waker.app.state.calls, ['wiremagic_get_project_state'])
  } finally {
    await session.close()
    await waker.app?.close()
  }
})

test('a stalled handshake is not a refusal: the app is never started, and cancelling ends the call', async () => {
  // Accepts connections and never answers: the handshake stalls instead of being refused.
  const sockets = new Set()
  const server = http.createServer(() => {})
  server.on('connection', (socket) => sockets.add(socket))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const waker = heldWaker(port)
  const session = await connectClient({ port, waker, timeouts: { ...WAKE, connectMs: 3_000 } })
  try {
    const cancel = new AbortController()
    const started = Date.now()
    const call = session.client
      .callTool({ name: 'wiremagic_create_controls', arguments: {} }, undefined, { signal: cancel.signal })
      .catch(() => null)
    await new Promise((resolve) => setTimeout(resolve, 200))
    cancel.abort()
    await call
    assert.ok(Date.now() - started < 1_500)
    assert.equal(waker.launches, 0)
  } finally {
    await session.close()
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('a call whose time ran out while the tool list was refreshed is not sent', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ port: app.port, waker: null, timeouts: { ...WAKE, connectMs: 2_000, callMs: 600 } })
  try {
    await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    // The app now offers a tool this session has not seen; reading the list takes past the call's time.
    app.addToolSilently()
    const [sessionId] = app.sessionIds()
    app.state.delayListForSession = sessionId
    app.state.delayListMs = 900
    const result = await session.client.callTool({ name: 'wiremagic_added_later', arguments: {} })
    assert.equal(result.isError, true)
    // The app is running, only slow: it is reported busy, not as a start that failed.
    assert.match(textOf(result), /^\[WM_APP_BUSY\]/)
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.deepEqual(app.state.calls, ['wiremagic_get_project_state'])
  } finally {
    await session.close()
    await app.close()
  }
})

test('a call the client cancelled before the refusal arrived never starts the app', async () => {
  // The connection is refused only after 300 ms; the client gives up at 100 ms.
  const refused = () =>
    new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
  const fetchImpl = () => new Promise((_, reject) => setTimeout(() => reject(refused()), 300))
  const waker = { launches: 0, launch() { waker.launches += 1; return true } }
  const upstream = createUpstream({
    endpoint: 'http://127.0.0.1:9/mcp',
    authorization: `Bearer ${TOKEN}`,
    clientVersion: { name: 'test-client', version: '1.0.0' },
    fetchImpl,
    timeouts: WAKE,
    waker
  })
  try {
    const cancel = new AbortController()
    const call = upstream
      .callTool({ name: 'wiremagic_create_controls', arguments: {} }, cancel.signal)
      .catch((error) => error)
    setTimeout(() => cancel.abort(), 100)
    await call
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal(waker.launches, 0)
  } finally {
    await upstream.close()
  }
})

test('a wake whose last connection attempt runs into the deadline reports an unfinished start', async () => {
  // Refused until the app is started; then every attempt hangs, as on a machine too busy to answer
  // before the call's time is up. The attempt fails at the deadline itself, not with a refusal.
  const refused = () =>
    new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
  let started = false
  const fetchImpl = () => (started ? new Promise(() => {}) : Promise.reject(refused()))
  const waker = {
    launches: 0,
    launch() {
      waker.launches += 1
      setTimeout(() => {
        started = true
      }, 150)
      return true
    }
  }
  const upstream = createUpstream({
    endpoint: 'http://127.0.0.1:9/mcp',
    authorization: `Bearer ${TOKEN}`,
    clientVersion: { name: 'test-client', version: '1.0.0' },
    fetchImpl,
    timeouts: { ...WAKE, connectMs: 5_000, callMs: 600 },
    waker
  })
  try {
    const failure = await upstream
      .callTool({ name: 'wiremagic_create_controls', arguments: {} })
      .then(() => null, (error) => error)
    assert.equal(waker.launches, 1)
    assert.equal(failure?.code, 'WM_APP_WAKE_TIMEOUT')
  } finally {
    await upstream.close()
  }
})

test("a wake that joins another caller's attempt reports a busy app when that attempt's own deadline ends it", async () => {
  // Refused until the app is started; then attempts hang. A tool-list read starts one at 200 ms
  // (its own deadline 1000 ms); the wake's next poll, at about 500 ms with the call's deadline of
  // 1200 ms as its limit, joins it. That attempt's deadline, not the call's, is what ends it.
  const refused = () =>
    new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
  let started = false
  const fetchImpl = () => (started ? new Promise(() => {}) : Promise.reject(refused()))
  const waker = { launches: 0, launch() { waker.launches += 1; return true } }
  const upstream = createUpstream({
    endpoint: 'http://127.0.0.1:9/mcp',
    authorization: `Bearer ${TOKEN}`,
    clientVersion: { name: 'test-client', version: '1.0.0' },
    fetchImpl,
    timeouts: { ...WAKE, connectMs: 800, callMs: 1_200, wakePollMs: 500 },
    waker
  })
  try {
    const began = Date.now()
    const call = upstream
      .callTool({ name: 'wiremagic_create_controls', arguments: {} })
      .then(() => null, (error) => error)
    await new Promise((resolve) => setTimeout(resolve, 200))
    started = true
    const list = upstream.listTools(3_000).catch(() => null)
    const failure = await call
    await list
    assert.equal(failure?.code, 'WM_APP_BUSY')
    assert.ok(Date.now() - began < 1_150, 'ended by the joined attempt, before the call deadline')
  } finally {
    await upstream.close()
  }
})

test('after a wake reached the app, a call that then runs out of time reports a busy app', async () => {
  const port = await closedPort()
  const waker = heldWaker(port)
  // The call has 1.5 s; the woken app's tool-list refresh takes about 1.6 s and then succeeds.
  const session = await connectClient({ port, waker, timeouts: { ...WAKE, connectMs: 4_000, callMs: 1_500 } })
  try {
    const call = session.client.callTool({ name: 'wiremagic_added_later', arguments: {} })
    await new Promise((resolve) => setTimeout(resolve, 200))
    await waker.start()
    waker.app.state.slowRefreshMs = 1_600
    await new Promise((resolve) => setTimeout(resolve, 300))
    // The first list (the session's) has been read; the tool appears for the refresh.
    waker.app.addToolSilently()
    const result = await call
    assert.equal(result.isError, true)
    assert.match(textOf(result), /^\[WM_APP_BUSY\]/)
    assert.deepEqual(waker.app.state.calls, [])
  } finally {
    await session.close()
    await waker.app?.close()
  }
})
