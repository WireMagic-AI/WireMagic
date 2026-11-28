/**
 * @file main — Starts the stdio entry: reads its own package data, then serves MCP over stdio.
 * @module wiremagic-mcp
 *
 * Owns: process lifecycle. Any unexpected failure ends the process with one fixed stderr line,
 * never a stack trace, path or message.
 */
import { readFileSync } from 'node:fs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { reportAndExit } from './diagnostics.mjs'
import { createProxy } from './proxy.mjs'

function readJson(relative) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'))
}

function failAndExit() {
  reportAndExit('WM_UPSTREAM_ERROR')
}

export async function run() {
  process.on('uncaughtException', failAndExit)
  process.on('unhandledRejection', failAndExit)
  // Node's debug logging (NODE_DEBUG=stream, http, net, * …) can print the tool traffic and the
  // token. Refuse to start before stdin is attached or any connection is made.
  if ((process.env.NODE_DEBUG ?? '').trim() !== '') {
    reportAndExit('WM_DEBUG_LOGGING_ON')
    return
  }

  const pkg = readJson('../package.json')
  const catalog = readJson('../catalog/catalog.json')
  const proxy = createProxy({ env: process.env, catalog, version: pkg.version })
  const transport = new StdioServerTransport()
  let closing = false
  const shutdown = async () => {
    if (closing) return
    closing = true
    await proxy.close().catch(() => {})
    process.exit(0)
  }
  transport.onclose = () => void shutdown()
  process.stdin.on('end', () => void shutdown())
  // A client that closes its end of stdout (EPIPE) has gone away: stop quietly.
  process.stdout.on('error', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
  process.on('SIGINT', () => void shutdown())
  await proxy.connect(transport)
}
