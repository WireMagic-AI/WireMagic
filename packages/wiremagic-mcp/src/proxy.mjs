/**
 * @file proxy — The stdio MCP server that MCP clients start, forwarding to the WireMagic app.
 * @module wiremagic-mcp
 *
 * Owns: the tool list this entry advertises (offline catalog until the app answers, then the
 * current session's list), list-change notifications, forwarding calls, and keeping the entry's
 * own failures to fixed text. Results and protocol errors from the app are returned unchanged and
 * are never written to stderr or any log; protocol errors this entry produces itself (for example
 * a malformed request) carry fixed text only, never the caller's input.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError
} from '@modelcontextprotocol/sdk/types.js'
import { readConnectionConfig } from './config.mjs'
import { diagnosticResult, reportToStderr } from './diagnostics.mjs'
import { createUpstream, TIMEOUTS, UpstreamFailure } from './upstream.mjs'

const FIXED_PROTOCOL_MESSAGES = Object.freeze({
  [ErrorCode.ParseError]: 'Parse error',
  [ErrorCode.InvalidRequest]: 'Invalid request',
  [ErrorCode.MethodNotFound]: 'Method not found',
  [ErrorCode.InvalidParams]: 'Invalid parameters',
  [ErrorCode.InternalError]: 'Internal error'
})

/**
 * Replaces the text of every error response this entry produces itself. Errors forwarded from the
 * app are recognised by request id and pass unchanged.
 */
function sanitizeOutgoing(transport, forwardedErrorIds) {
  const send = transport.send.bind(transport)
  transport.send = (message, options) => {
    if (message && typeof message === 'object' && 'error' in message && message.error) {
      if (message.id !== undefined && forwardedErrorIds.has(message.id)) {
        forwardedErrorIds.delete(message.id)
      } else {
        const code = typeof message.error.code === 'number' ? message.error.code : ErrorCode.InternalError
        message = {
          jsonrpc: '2.0',
          id: message.id ?? null,
          error: { code, message: FIXED_PROTOCOL_MESSAGES[code] ?? 'Request failed' }
        }
      }
    }
    return send(message, options)
  }
  return transport
}

/**
 * Builds the proxy. `connect(transport)` serves MCP on that transport (stdio in production).
 * Initialization and listing never wait for the app beyond a short probe.
 */
export function createProxy({
  env,
  catalog,
  version,
  stderr = process.stderr,
  fetchImpl,
  timeouts = TIMEOUTS,
  waker = null
}) {
  const config = readConnectionConfig(env)
  if (!config.ok) reportToStderr(config.code, stderr)

  const server = new Server(
    { name: 'wiremagic-mcp', version },
    { capabilities: { tools: { listChanged: true } }, instructions: catalog.instructions ?? undefined }
  )
  const forwardedErrorIds = new Set()

  // The tool list most recently returned to the client, as a string for comparison.
  let advertised = null

  const publish = (tools) => {
    const snapshot = JSON.stringify(tools)
    if (advertised !== null && snapshot !== advertised) {
      advertised = snapshot
      void server.sendToolListChanged().catch(() => {})
    }
  }

  const upstream = config.ok
    ? createUpstream({
        endpoint: config.endpoint,
        authorization: config.authorization,
        clientVersion: version,
        fetchImpl,
        timeouts,
        waker,
        onToolsUpdated: publish
      })
    : null

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    let tools = catalog.tools
    if (upstream) {
      try {
        tools = await upstream.listTools(timeouts.listProbeMs)
      } catch {
        tools = catalog.tools
      }
    }
    advertised = JSON.stringify(tools)
    return { tools }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    if (!config.ok) return diagnosticResult(config.code)
    try {
      return await upstream.callTool(request.params, extra.signal)
    } catch (error) {
      if (error instanceof McpError) {
        // The app's own protocol error (for example invalid arguments) reaches the client unchanged.
        forwardedErrorIds.add(extra.requestId)
        throw error
      }
      const code = error instanceof UpstreamFailure ? error.code : 'WM_UPSTREAM_ERROR'
      reportToStderr(code, stderr)
      return diagnosticResult(code)
    }
  })

  return {
    server,
    async connect(transport) {
      await server.connect(sanitizeOutgoing(transport, forwardedErrorIds))
    },
    async close() {
      if (upstream) await upstream.close()
      await server.close().catch(() => {})
    }
  }
}
