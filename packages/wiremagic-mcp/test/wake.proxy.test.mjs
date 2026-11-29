import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createProxy } from '../src/proxy.mjs'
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
