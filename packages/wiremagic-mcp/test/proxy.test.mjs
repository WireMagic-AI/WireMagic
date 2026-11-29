import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { createProxy } from '../src/proxy.mjs'
import { createUpstream } from '../src/upstream.mjs'
import { createDirectFetch } from '../src/directFetch.mjs'
import { PNG_BASE64, startFakeApp } from './fakeApp.mjs'

const TOKEN = 'SENTINELTOKEN_abcdefghijklmnopqrstuvwxyz012'
const BIN = new URL('../bin/wiremagic-mcp.mjs', import.meta.url).pathname
const catalog = JSON.parse(readFileSync(new URL('../catalog/catalog.json', import.meta.url), 'utf8'))
const FAST = { connectMs: 400, listProbeMs: 300, callMs: 600, closeMs: 300 }

function captureStream() {
  const lines = []
  return { lines, write: (text) => lines.push(text) }
}

async function connectClient({ env, timeouts = FAST }) {
  const stderr = captureStream()
  const proxy = createProxy({ env, catalog, version: '0.0.0-test', stderr, timeouts })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await proxy.connect(serverTransport)
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  const changes = []
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => changes.push(Date.now()))
  await client.connect(clientTransport)
  return {
    client,
    proxy,
    stderr,
    changes,
    async close() {
      await client.close()
      await proxy.close()
    }
  }
}

const envFor = (app, token = TOKEN) => ({ WIREMAGIC_MCP_URL: app.endpoint, WIREMAGIC_MCP_TOKEN: token })
const textOf = (result) => result.content.map((item) => item.text ?? '').join('\n')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (predicate, ms = 2000) => {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await sleep(20)
  }
}

test('without configuration: offline catalog, fixed setup diagnostic, no secrets anywhere', async () => {
  const session = await connectClient({ env: {} })
  try {
    const { tools } = await session.client.listTools()
    assert.equal(tools.length, catalog.tools.length)
    assert.equal(session.client.getInstructions(), catalog.instructions)
    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.equal(result.isError, true)
    assert.match(textOf(result), /^\[WM_NOT_CONFIGURED\]/)
    assert.deepEqual(session.stderr.lines, ['wiremagic-mcp: WM_NOT_CONFIGURED\n'])
  } finally {
    await session.close()
  }
})

test('app not running: offline catalog and a fixed diagnostic without the token', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const endpoint = app.endpoint
  await app.close()
  const session = await connectClient({ env: { WIREMAGIC_MCP_URL: endpoint, WIREMAGIC_MCP_TOKEN: TOKEN } })
  try {
    const { tools } = await session.client.listTools()
    assert.equal(tools.length, catalog.tools.length)
    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.match(textOf(result), /^\[WM_APP_NOT_RUNNING\]/)
    assert.ok(session.stderr.lines.every((line) => /^wiremagic-mcp: WM_[A-Z_]+\n$/.test(line)))
    assert.ok(!session.stderr.lines.join('').includes(TOKEN))
    assert.ok(!textOf(result).includes(TOKEN))
  } finally {
    await session.close()
  }
})

test('live tools and app results pass through unchanged, including title, annotations, _meta and isError', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    const { tools } = await session.client.listTools()
    const state = tools.find((tool) => tool.name === 'wiremagic_get_project_state')
    assert.equal(state.title, 'Get project state')
    assert.deepEqual(state.annotations, { readOnlyHint: true })
    const text = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.deepEqual(text, {
      content: [{ type: 'text', text: '{"projectName":"Fake project"}' }],
      _meta: { 'wiremagic/revision': 7 }
    })
    const image = await session.client.callTool({ name: 'wiremagic_export_preview', arguments: {} })
    assert.deepEqual(image.content[0], { type: 'image', mimeType: 'image/png', data: PNG_BASE64 })
    const structured = await session.client.callTool({ name: 'wiremagic_get_control_specs', arguments: {} })
    assert.deepEqual(structured.structuredContent, { count: 1 })
    const failed = await session.client.callTool({
      name: 'wiremagic_modify_control',
      arguments: { controlId: 'SENTINEL_ARGUMENT' }
    })
    assert.equal(failed.isError, true)
    assert.equal(textOf(failed), 'control not found: SENTINEL_ARGUMENT')
    assert.ok(!session.stderr.lines.join('').includes('SENTINEL'))
  } finally {
    await session.close()
    await app.close()
  }
})

test('a forwarded call tells the app when the entry gives up, keeping the client _meta', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    const before = Date.now()
    await session.client.callTool({
      name: 'wiremagic_get_project_state',
      arguments: {},
      _meta: { progressToken: 'p1' }
    })
    const [meta] = app.state.callMeta
    assert.equal(meta.progressToken, 'p1')
    assert.ok(meta['wiremagic.ai/deadline'] > before)
  } finally {
    await session.close()
    await app.close()
  }
})

test('an invalid-argument answer from the app reaches the client exactly as a direct client sees it', async () => {
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const app = await startFakeApp({ token: TOKEN })
  const direct = new Client({ name: 'direct', version: '1.0.0' })
  await direct.connect(
    new StreamableHTTPClientTransport(new URL(app.endpoint), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } }
    })
  )
  const session = await connectClient({ env: envFor(app) })
  const call = { name: 'wiremagic_modify_control', arguments: { controlId: 42 } }
  const outcome = (promise) => promise.then((value) => ({ value }), (error) => ({ error: { code: error.code, message: error.message } }))
  try {
    const viaDirect = await outcome(direct.callTool(call))
    const viaEntry = await outcome(session.client.callTool(call))
    assert.deepEqual(viaEntry, viaDirect)
  } finally {
    await direct.close()
    await session.close()
    await app.close()
  }
})

test('a rejected token is reported with a fixed code and the token never appears', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const wrong = 'SENTINELWRONG_abcdefghijklmnopqrstuvwxyz0'
  const session = await connectClient({ env: envFor(app, wrong) })
  try {
    const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.match(textOf(result), /^\[WM_TOKEN_REJECTED\]/)
    const everything = session.stderr.lines.join('') + textOf(result)
    assert.ok(!everything.includes(wrong) && !everything.includes(TOKEN))
  } finally {
    await session.close()
    await app.close()
  }
})

test('an expired session is re-established and the call runs exactly once', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    await session.client.callTool({ name: 'wiremagic_create_controls', arguments: { label: 'first' } })
    await app.expireSessions()
    const result = await session.client.callTool({ name: 'wiremagic_create_controls', arguments: { label: 'second' } })
    assert.equal(textOf(result), 'created')
    assert.deepEqual(app.state.executed, ['first', 'second'])
  } finally {
    await session.close()
    await app.close()
  }
})

test('concurrent calls after expiry share one reconnection and each runs once', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    await session.client.callTool({ name: 'wiremagic_create_controls', arguments: { label: 'warm' } })
    await app.expireSessions()
    const before = app.state.initializeCount
    await Promise.all(
      ['a', 'b', 'c'].map((label) =>
        session.client.callTool({ name: 'wiremagic_create_controls', arguments: { label } })
      )
    )
    assert.equal(app.state.initializeCount - before, 1)
    assert.deepEqual([...app.state.executed].sort(), ['a', 'b', 'c', 'warm'])
  } finally {
    await session.close()
    await app.close()
  }
})

test('a lost reply after the app ran the call is outcome unknown and is not sent again', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    await session.client.listTools()
    app.state.dropNextCallResponse = true
    const result = await session.client.callTool({ name: 'wiremagic_create_controls', arguments: { label: 'once' } })
    assert.match(textOf(result), /^\[WM_OUTCOME_UNKNOWN\]/)
    assert.deepEqual(app.state.executed, ['once'])
  } finally {
    await session.close()
    await app.close()
  }
})

test('a call that hangs ends within the timeout as outcome unknown, without a replay', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    const started = Date.now()
    const result = await session.client.callTool({ name: 'wiremagic_slow', arguments: { ms: 3000 } })
    assert.match(textOf(result), /^\[WM_OUTCOME_UNKNOWN\]/)
    assert.ok(Date.now() - started < 2000)
    assert.deepEqual(app.state.executed, ['slow'])
  } finally {
    await session.close()
    await app.close()
  }
})

for (const stall of ['hangInitialize', 'hangInitializedNotification', 'hangToolsList']) {
  test(`a stalled handshake step (${stall}) ends within the deadline and its request is aborted`, async () => {
    const app = await startFakeApp({ token: TOKEN })
    app.state[stall] = true
    const session = await connectClient({ env: envFor(app) })
    try {
      const started = Date.now()
      const { tools } = await session.client.listTools()
      assert.equal(tools.length, catalog.tools.length)
      assert.ok(Date.now() - started < 1000)
      const result = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
      assert.match(textOf(result), /^\[WM_APP_BUSY\]/)
      assert.ok(Date.now() - started < 3000)
      await waitFor(() => app.state.abortedRequests.includes('POST'))
    } finally {
      await session.close()
      await app.close()
    }
  })
}

test('the first call to a tool the app does not have gets a fixed code and is not forwarded', async () => {
  const app = await startFakeApp({ token: TOKEN, toolSet: 'reduced' })
  const session = await connectClient({ env: envFor(app) })
  try {
    const result = await session.client.callTool({ name: 'wiremagic_only_in_full', arguments: {} })
    assert.match(textOf(result), /^\[WM_TOOL_UNAVAILABLE\]/)
    assert.deepEqual(app.state.calls, [])
  } finally {
    await session.close()
    await app.close()
  }
})

test('after reconnecting to an app with fewer tools, a missing tool is refused before replay and the client is told', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    const first = await session.client.listTools()
    assert.ok(first.tools.some((tool) => tool.name === 'wiremagic_only_in_full'))
    await app.notifyToolsChanged('reduced')
    const missing = await session.client.callTool({ name: 'wiremagic_only_in_full', arguments: {} })
    assert.match(textOf(missing), /^\[WM_TOOL_UNAVAILABLE\]/)
    assert.deepEqual(app.state.calls, [])
    await waitFor(() => session.changes.length > 0)
    const second = await session.client.listTools()
    assert.ok(!second.tools.some((tool) => tool.name === 'wiremagic_only_in_full'))
  } finally {
    await session.close()
    await app.close()
  }
})

test('a tool added by the running app is announced to the client', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  try {
    await session.client.listTools()
    await sleep(100)
    app.addToolLive()
    await waitFor(() => session.changes.length > 0)
    const { tools } = await session.client.listTools()
    assert.ok(tools.some((tool) => tool.name === 'wiremagic_added_later'))
  } finally {
    await session.close()
    await app.close()
  }
})

test("a late tool list from a replaced session does not overwrite the current session's list", async () => {
  const app = await startFakeApp({ token: TOKEN })
  const updates = []
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    timeouts: { ...FAST, callMs: 2000 },
    onToolsUpdated: (tools) => updates.push(tools.map((tool) => tool.name))
  })
  try {
    await upstream.connect()
    const [oldSession] = app.sessionIds()
    app.state.delayListForSession = oldSession
    app.state.delayListMs = 500
    app.addToolLive() // the old session starts a refresh that answers late
    await sleep(50)
    await app.notifyToolsChanged('reduced')
    await upstream.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    await sleep(700) // the late answer for the old session has now arrived
    assert.ok(!upstream.tools.some((tool) => tool.name === 'wiremagic_only_in_full'))
    assert.ok(!upstream.tools.some((tool) => tool.name === 'wiremagic_added_later'))
    assert.ok(!updates.at(-1).includes('wiremagic_only_in_full'))
  } finally {
    await upstream.close()
    await app.close()
  }
})

test('a client cancellation reaches the app, keeps the session, and the late completion is harmless', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app), timeouts: { ...FAST, callMs: 5000 } })
  try {
    await session.client.listTools()
    const controller = new AbortController()
    const pending = session.client.callTool(
      { name: 'wiremagic_slow', arguments: { ms: 400 } },
      undefined,
      { signal: controller.signal }
    )
    setTimeout(() => controller.abort(), 100)
    await assert.rejects(pending)
    await waitFor(() => app.state.cancelled > 0)
    await sleep(500)
    const after = await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.equal(after.isError, undefined)
    assert.equal(app.state.initializeCount, 1)
  } finally {
    await session.close()
    await app.close()
  }
})

test('closing is bounded when the app never answers the session end, and the request is cut', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const session = await connectClient({ env: envFor(app) })
  await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
  app.state.hangDelete = true
  const started = Date.now()
  await session.close()
  assert.ok(Date.now() - started < 2000)
  await waitFor(() => app.state.abortedRequests.includes('DELETE'))
  await app.close()
})

test('a closed upstream drops a connection that completes late', async () => {
  const app = await startFakeApp({ token: TOKEN })
  app.state.delayInitializeMs = 200
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    timeouts: FAST
  })
  const pending = upstream.connect().catch((error) => error)
  await sleep(50)
  await upstream.close()
  const outcome = await pending
  assert.equal(app.state.initializeCount, 1)
  assert.equal(upstream.connected, false)
  assert.ok(outcome instanceof Error)
  await app.close()
})

function spawnEntry(env) {
  return spawn(process.execPath, [BIN], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
}

function collect(stream) {
  const chunks = []
  stream.on('data', (chunk) => chunks.push(String(chunk)))
  return () => chunks.join('')
}

test('the real executable speaks MCP on stdout only and writes fixed codes to stderr', async () => {
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js')
  const app = await startFakeApp({ token: TOKEN })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [BIN],
    env: { PATH: process.env.PATH, WIREMAGIC_MCP_URL: app.endpoint, WIREMAGIC_MCP_TOKEN: 'SENTINELWRONG_abcdefghijklmnopqrstuvwxyz0' },
    stderr: 'pipe'
  })
  const stderrChunks = []
  transport.stderr?.on('data', (chunk) => stderrChunks.push(String(chunk)))
  const client = new Client({ name: 'stdio-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    assert.equal(tools.length, catalog.tools.length)
    const result = await client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.match(textOf(result), /^\[WM_TOKEN_REJECTED\]/)
  } finally {
    await client.close()
    await app.close()
  }
  const stderr = stderrChunks.join('')
  assert.ok(stderr.length > 0)
  for (const line of stderr.trim().split('\n')) assert.match(line, /^wiremagic-mcp: WM_[A-Z_]+$/)
  assert.ok(!stderr.includes('SENTINEL'))
})

test('configured proxies never see the request: the entry connects directly', async () => {
  let proxyHits = 0
  const proxy = http.createServer((req, res) => {
    proxyHits += 1
    res.writeHead(502).end()
  })
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js')
  const app = await startFakeApp({ token: TOKEN })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [BIN],
    env: {
      PATH: process.env.PATH,
      HTTP_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      HTTPS_PROXY: proxyUrl,
      ALL_PROXY: proxyUrl,
      NO_PROXY: '',
      NODE_USE_ENV_PROXY: '1',
      WIREMAGIC_MCP_URL: app.endpoint,
      WIREMAGIC_MCP_TOKEN: TOKEN
    },
    stderr: 'pipe'
  })
  const client = new Client({ name: 'proxy-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const result = await client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    assert.equal(textOf(result), '{"projectName":"Fake project"}')
    assert.equal(proxyHits, 0)
  } finally {
    await client.close()
    await app.close()
    await new Promise((resolve) => proxy.close(resolve))
  }
})

test('a client that closes stdout ends the entry quietly, without a stack trace', async () => {
  const child = spawnEntry({})
  const stderr = collect(child.stderr)
  child.stdout.destroy()
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"x","version":"1"}}}\n')
  child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n')
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill()
      resolve('timeout')
    }, 5000)
    child.on('close', (exitCode) => {
      clearTimeout(timer)
      resolve(exitCode)
    })
  })
  assert.notEqual(code, 'timeout')
  for (const line of stderr().trim().split('\n').filter(Boolean)) assert.match(line, /^wiremagic-mcp: WM_[A-Z_]+$/)
})

test('a malformed request gets fixed error text, never the caller input', async () => {
  const child = spawnEntry({})
  const stdout = collect(child.stdout)
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{"SENTINEL_KEY":"SENTINEL_VALUE"},"clientInfo":{"name":7}}}\n')
  await waitFor(() => stdout().includes('"id":1'), 3000)
  child.kill()
  const reply = JSON.parse(stdout().trim().split('\n').find((line) => line.includes('"id":1')))
  assert.ok(reply.error)
  assert.ok(!JSON.stringify(reply).includes('SENTINEL'))
})

test('a handshake that ends past its deadline leaves no unhandled rejection behind', async () => {
  const app = await startFakeApp({ token: TOKEN })
  app.state.delayInitializeMs = 60
  let unhandled = 0
  const onUnhandled = () => {
    unhandled += 1
  }
  process.on('unhandledRejection', onUnhandled)
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    timeouts: { ...FAST, connectMs: 40 }
  })
  try {
    await upstream.listTools(40).catch(() => {})
    await sleep(300)
    assert.equal(unhandled, 0)
  } finally {
    process.off('unhandledRejection', onUnhandled)
    await upstream.close()
    await app.close()
  }
})

test('listing never returns the tools of a session that stopped being current meanwhile', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    timeouts: { ...FAST, connectMs: 2000, callMs: 2000 }
  })
  try {
    await upstream.connect()
    const [oldSession] = app.sessionIds()
    app.state.delayListForSession = oldSession
    app.state.delayListMs = 400
    const listing = upstream.listTools(2000)
    await sleep(50)
    await app.notifyToolsChanged('reduced')
    await upstream.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    const tools = await listing
    assert.ok(!tools.some((tool) => tool.name === 'wiremagic_only_in_full'))
  } finally {
    await upstream.close()
    await app.close()
  }
})

test('a tool missing from a stale list is found after the app restarted with more tools', async () => {
  const app = await startFakeApp({ token: TOKEN, toolSet: 'reduced' })
  const session = await connectClient({ env: envFor(app) })
  try {
    await session.client.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    await app.notifyToolsChanged('full')
    const result = await session.client.callTool({ name: 'wiremagic_only_in_full', arguments: {} })
    assert.equal(textOf(result), 'full')
  } finally {
    await session.close()
    await app.close()
  }
})

for (const debug of ['stream', 'http,net', '*']) {
  test(`with NODE_DEBUG=${debug} the entry refuses to start and prints only a fixed code`, async () => {
    const child = spawnEntry({ NODE_DEBUG: debug, WIREMAGIC_MCP_URL: 'http://127.0.0.1:14712/mcp', WIREMAGIC_MCP_TOKEN: TOKEN })
    const stdout = collect(child.stdout)
    const stderr = collect(child.stderr)
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{"SENTINEL_ARG":true},"clientInfo":{"name":"x","version":"1"}}}\n')
    // 'close' waits until stdout and stderr are drained, unlike 'exit'.
    const code = await new Promise((resolve) => child.on('close', resolve))
    assert.equal(code, 1)
    assert.equal(stdout(), '')
    assert.ok(!stderr().includes('SENTINEL'))
    if (debug === '*') {
      // Node prints its own module-loading debug lines around the entry's code; the fixed code is
      // there, and nothing from the client or the token appears.
      assert.ok(stderr().includes('wiremagic-mcp: WM_DEBUG_LOGGING_ON\n'))
    } else {
      assert.equal(stderr(), 'wiremagic-mcp: WM_DEBUG_LOGGING_ON\n')
    }
  })
}

test('the refusal line is written in full even when stderr is read slowly', async () => {
  // NODE_DEBUG=* makes Node write far more than a pipe holds before the entry runs, so the line
  // waits behind it; exiting before it is written would drop it.
  const child = spawnEntry({ NODE_DEBUG: '*', WIREMAGIC_MCP_URL: 'http://127.0.0.1:14712/mcp', WIREMAGIC_MCP_TOKEN: TOKEN })
  const stderr = collect(child.stderr)
  child.stderr.pause()
  setTimeout(() => child.stderr.resume(), 300)
  const code = await new Promise((resolve) => child.on('close', resolve))
  assert.equal(code, 1)
  assert.ok(stderr().includes('wiremagic-mcp: WM_DEBUG_LOGGING_ON\n'))
})

/** A fetch that, once armed, holds answered tools/list responses until `count` have arrived. */
function barrierFetch(endpoint, count) {
  const base = createDirectFetch(endpoint)
  let armed = false
  let held = 0
  let release = () => {}
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const fetchImpl = async (url, init = {}) => {
    const response = await base(url, init)
    if (armed && init.method === 'POST' && String(init.body ?? '').includes('"tools/list"')) {
      held += 1
      if (held >= count) {
        armed = false
        release()
      }
      await gate
    }
    return response
  }
  fetchImpl.arm = () => {
    armed = true
  }
  fetchImpl.release = () => release()
  fetchImpl.destroy = () => base.destroy()
  return fetchImpl
}

test('concurrent calls to a tool missing from the cached list all reach the app', async () => {
  const app = await startFakeApp({ token: TOKEN })
  // All three confirmation reads are in flight before any answer arrives.
  const fetchImpl = barrierFetch(app.endpoint, 3)
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    fetchImpl,
    timeouts: { ...FAST, connectMs: 3000, callMs: 3000 }
  })
  try {
    await upstream.connect()
    app.addToolSilently()
    fetchImpl.arm()
    const results = await Promise.all(
      [1, 2, 3].map(() => upstream.callTool({ name: 'wiremagic_added_later', arguments: {} }))
    )
    assert.deepEqual(
      results.map((result) => result.content[0].text),
      ['added', 'added', 'added']
    )
    assert.deepEqual(app.state.calls, ['wiremagic_added_later', 'wiremagic_added_later', 'wiremagic_added_later'])
  } finally {
    fetchImpl.release()
    await upstream.close()
    await app.close()
  }
})

test('a redirect back to the endpoint is refused, so a call is sent exactly once', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    timeouts: { ...FAST, connectMs: 3000, callMs: 3000 }
  })
  try {
    await upstream.connect()
    app.state.redirectCalls = true
    await assert.rejects(
      upstream.callTool({ name: 'wiremagic_create_controls', arguments: { label: 'once' } }),
      (error) => error.code === 'WM_OUTCOME_UNKNOWN'
    )
    assert.deepEqual(app.state.calls, ['wiremagic_create_controls'])
    assert.deepEqual(app.state.executed, [])
  } finally {
    await upstream.close()
    await app.close()
  }
})

/** A fetch that can hold one answered tools/list response until released. */
function gatedFetch(endpoint) {
  const base = createDirectFetch(endpoint)
  let armed = false
  let gate = Promise.resolve()
  let release = () => {}
  let failStatus = null
  const fetchImpl = async (url, init = {}) => {
    const response = await base(url, init)
    if (armed && init.method === 'POST' && String(init.body ?? '').includes('"tools/list"')) {
      armed = false
      await gate
      if (failStatus) {
        // The held answer is replaced by an HTTP failure.
        await response.body?.cancel().catch(() => {})
        return new Response(null, { status: failStatus })
      }
    }
    return response
  }
  fetchImpl.arm = () => {
    armed = true
    gate = new Promise((resolve) => {
      release = resolve
    })
  }
  fetchImpl.release = (status = null) => {
    failStatus = status
    release()
  }
  fetchImpl.destroy = () => base.destroy()
  return fetchImpl
}

for (const [label, settleHeld] of [
  ['fails', (fetchImpl) => fetchImpl.release(503)],
  ['hangs', () => {}]
]) {
  test(`a superseded confirmation read that ${label} neither decides nor retires the session`, async () => {
    const app = await startFakeApp({ token: TOKEN })
    const fetchImpl = gatedFetch(app.endpoint)
    const upstream = createUpstream({
      endpoint: app.endpoint,
      authorization: `Bearer ${TOKEN}`,
      clientVersion: '0.0.0-test',
      fetchImpl,
      timeouts: { ...FAST, connectMs: 3000, callMs: 3000 }
    })
    try {
      await upstream.connect()
      app.addToolSilently()
      fetchImpl.arm()
      const pending = upstream.callTool({ name: 'wiremagic_added_later', arguments: {} })
      await sleep(150) // the confirmation read is held
      const listed = await upstream.listTools(2000) // a newer read of the same session
      assert.ok(listed.some((tool) => tool.name === 'wiremagic_added_later'))
      settleHeld(fetchImpl)
      const started = Date.now()
      const result = await pending
      assert.equal(result.content[0].text, 'added')
      assert.ok(Date.now() - started < 1000)
      assert.deepEqual(app.state.calls, ['wiremagic_added_later'])
      assert.equal(upstream.connected, true)
    } finally {
      fetchImpl.release()
      await upstream.close()
      await app.close()
    }
  })
}

test('a late negative list in the same session does not hide a tool a newer list of that session offers', async () => {
  const app = await startFakeApp({ token: TOKEN })
  const fetchImpl = gatedFetch(app.endpoint)
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    fetchImpl,
    timeouts: { ...FAST, connectMs: 3000, callMs: 3000 }
  })
  try {
    await upstream.connect()
    fetchImpl.arm()
    const pending = upstream.callTool({ name: 'wiremagic_added_later', arguments: {} })
    await sleep(150) // the app has answered the held confirmation list, without the tool
    app.addToolLive() // then adds the tool and announces it; the refresh is not held
    await waitFor(() => (upstream.tools ?? []).some((tool) => tool.name === 'wiremagic_added_later'))
    fetchImpl.release() // the stale negative list arrives now
    const result = await pending
    assert.equal(result.content[0].text, 'added')
  } finally {
    fetchImpl.release()
    await upstream.close()
    await app.close()
  }
})

test('a late negative list from a replaced session does not hide a tool the current session offers', async () => {
  const app = await startFakeApp({ token: TOKEN, toolSet: 'reduced' })
  const fetchImpl = gatedFetch(app.endpoint)
  const upstream = createUpstream({
    endpoint: app.endpoint,
    authorization: `Bearer ${TOKEN}`,
    clientVersion: '0.0.0-test',
    fetchImpl,
    timeouts: { ...FAST, connectMs: 3000, callMs: 3000 }
  })
  try {
    await upstream.connect()
    fetchImpl.arm()
    const pending = upstream.callTool({ name: 'wiremagic_only_in_full', arguments: {} })
    await sleep(150) // the old session has answered the held confirmation list, without the tool
    // The app restarts with the full tool set; another call moves to a new session.
    app.state.toolSet = 'full'
    app.forgetSessions()
    await upstream.callTool({ name: 'wiremagic_get_project_state', arguments: {} })
    fetchImpl.release() // the old session's stale, successful negative list arrives now
    const result = await pending
    assert.equal(result.content[0].text, 'full')
  } finally {
    fetchImpl.release()
    await upstream.close()
    await app.close()
  }
})
