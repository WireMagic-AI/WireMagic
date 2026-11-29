// A stand-in for WireMagic's Agent Bridge HTTP server, following the rules of the app's
// httpServer.ts: 127.0.0.1 only, bearer token, Origin refused, initialize first, a session per
// client, unknown session -> 404, and both JSON and event-stream accepted on POST.
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

export const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

export async function startFakeApp({ token, toolSet = 'full', port = 0 } = {}) {
  const sessions = new Map()
  const state = {
    executed: [],
    calls: [],
    callMeta: [],
    cancelled: 0,
    abortedRequests: [],
    initializeCount: 0,
    hangInitialize: false,
    delayInitializeMs: 0,
    hangInitializedNotification: false,
    hangToolsList: false,
    /** Answer each session's first tools/list at once and later ones (refreshes) this much later. */
    slowRefreshMs: 0,
    listsBySession: new Map(),
    delayListForSession: null,
    delayListMs: 0,
    hangDelete: false,
    dropNextCallResponse: false,
    redirectCalls: false,
    toolSet,
    servers: new Set()
  }

  function buildServer() {
    const server = new McpServer(
      { name: 'wiremagic-agent-bridge', version: '0.1.0' },
      { instructions: 'fake app instructions' }
    )
    server.registerTool(
      'wiremagic_get_project_state',
      {
        title: 'Get project state',
        description: 'Read the project.',
        inputSchema: {},
        annotations: { readOnlyHint: true }
      },
      async () => ({
        content: [{ type: 'text', text: '{"projectName":"Fake project"}' }],
        _meta: { 'wiremagic/revision': 7 }
      })
    )
    server.registerTool(
      'wiremagic_export_preview',
      { description: 'Export a preview.', inputSchema: {} },
      async () => ({
        content: [
          { type: 'image', mimeType: 'image/png', data: PNG_BASE64 },
          { type: 'text', text: '{"width":1,"height":1}' }
        ]
      })
    )
    server.registerTool(
      'wiremagic_get_control_specs',
      { description: 'Specs.', inputSchema: {}, outputSchema: { count: z.number() } },
      async () => ({ structuredContent: { count: 1 }, content: [{ type: 'text', text: '{"count":1}' }] })
    )
    server.registerTool(
      'wiremagic_modify_control',
      { description: 'Modify one control.', inputSchema: { controlId: z.string() } },
      async ({ controlId }) => ({
        isError: true,
        content: [{ type: 'text', text: `control not found: ${controlId}` }]
      })
    )
    server.registerTool(
      'wiremagic_create_controls',
      { description: 'Create controls.', inputSchema: { label: z.string().optional() } },
      async ({ label }) => {
        state.executed.push(label ?? 'create')
        return { content: [{ type: 'text', text: 'created' }] }
      }
    )
    server.registerTool(
      'wiremagic_slow',
      { description: 'Never answers in time.', inputSchema: { ms: z.number() } },
      async ({ ms }) => {
        state.executed.push('slow')
        await new Promise((resolve) => setTimeout(resolve, ms))
        return { content: [{ type: 'text', text: 'late' }] }
      }
    )
    if (state.toolSet === 'full') {
      server.registerTool(
        'wiremagic_only_in_full',
        { description: 'Present only in the full tool set.', inputSchema: {} },
        async () => ({ content: [{ type: 'text', text: 'full' }] })
      )
    }
    state.servers.add(server)
    return server
  }

  const httpServer = http.createServer(async (req, res) => {
    res.on('close', () => {
      if (!res.writableFinished) state.abortedRequests.push(req.method)
    })
    if (req.headers.origin) {
      res.writeHead(403).end()
      return
    }
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end()
      return
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
    const sessionId = req.headers['mcp-session-id']
    let session = sessionId ? sessions.get(sessionId) : undefined

    if (req.method === 'DELETE' && state.hangDelete) return // never answer
    if (sessionId && !session) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null }))
      return
    }
    if (!session) {
      if (req.method !== 'POST' || !isInitializeRequest(body)) {
        res.writeHead(400).end()
        return
      }
      state.initializeCount += 1
      if (state.hangInitialize) return // never answer
      if (state.delayInitializeMs) await new Promise((resolve) => setTimeout(resolve, state.delayInitializeMs))
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (id) => sessions.set(id, session)
      })
      session = { transport, server: buildServer() }
      transport.onclose = () => {
        if (transport.sessionId) sessions.delete(transport.sessionId)
      }
      await session.server.connect(transport)
    }
    if (req.method === 'POST' && body?.method === 'notifications/initialized' && state.hangInitializedNotification) {
      return // never answer
    }
    if (req.method === 'POST' && body?.method === 'notifications/cancelled') state.cancelled += 1
    if (req.method === 'POST' && body?.method === 'tools/list') {
      if (state.hangToolsList) return // never answer
      const lists = (state.listsBySession.get(sessionId) ?? 0) + 1
      state.listsBySession.set(sessionId, lists)
      if (state.slowRefreshMs && lists > 1) {
        await new Promise((resolve) => setTimeout(resolve, state.slowRefreshMs))
      }
      if (state.delayListMs && sessionId && sessionId === state.delayListForSession) {
        await new Promise((resolve) => setTimeout(resolve, state.delayListMs))
      }
    }
    if (req.method === 'POST' && body?.method === 'tools/call') {
      state.calls.push(body.params?.name)
      state.callMeta.push(body.params?._meta ?? null)
    }
    if (req.method === 'POST' && body?.method === 'tools/call' && state.redirectCalls) {
      // Answer every call with a redirect back to the same endpoint, without running it.
      res.writeHead(307, { location: `http://127.0.0.1:${httpServer.address().port}/mcp` }).end()
      return
    }
    if (req.method === 'POST' && body?.method === 'tools/call' && state.dropNextCallResponse) {
      state.dropNextCallResponse = false
      // Let the tool run, then lose the reply: the client cannot know the outcome.
      res.writeHead = () => {
        req.socket.destroy()
        return res
      }
    }
    await session.transport.handleRequest(req, res, body)
  })

  await new Promise((resolve) => httpServer.listen(port, '127.0.0.1', resolve))
  const actualPort = httpServer.address().port

  return {
    port: actualPort,
    endpoint: `http://127.0.0.1:${actualPort}/mcp`,
    state,
    sessionIds() {
      return [...sessions.keys()]
    },
    forgetSessions() {
      // The app no longer knows these sessions (requests get 404), but their streams stay open.
      sessions.clear()
    },
    async expireSessions() {
      // Like the app's expiry: the session ends on the server side.
      const ending = [...sessions.values()]
      sessions.clear()
      for (const session of ending) await session.transport.close().catch(() => {})
    },
    addToolLive() {
      for (const server of state.servers) {
        if (!server.isConnected()) continue
        server.registerTool(
          'wiremagic_added_later',
          { description: 'Added while connected.', inputSchema: {} },
          async () => ({ content: [{ type: 'text', text: 'added' }] })
        )
      }
    },
    addToolSilently() {
      // The app offers the tool from now on, but tells no client.
      for (const server of state.servers) {
        if (!server.isConnected()) continue
        server.sendToolListChanged = () => {}
        server.registerTool(
          'wiremagic_added_later',
          { description: 'Added while connected.', inputSchema: {} },
          async () => ({ content: [{ type: 'text', text: 'added' }] })
        )
        delete server.sendToolListChanged
      }
    },
    async notifyToolsChanged(toolSet) {
      state.toolSet = toolSet
      const ending = [...sessions.values()]
      sessions.clear()
      for (const session of ending) await session.server.close().catch(() => {})
    },
    async close() {
      for (const session of sessions.values()) await session.transport.close().catch(() => {})
      await new Promise((resolve) => {
        httpServer.closeAllConnections?.()
        httpServer.close(() => resolve())
      })
    }
  }
}
