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
import { createAppWaker, appCatalogPath } from './wake.mjs'

function readJson(relative) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'))
}

/**
 * This entry's version. A single-file build (the copy WireMagic ships in its resources) has it
 * written in as WIREMAGIC_MCP_BUNDLED_VERSION, since no package.json travels with it.
 */
function entryVersion() {
  if (typeof WIREMAGIC_MCP_BUNDLED_VERSION === 'string') return WIREMAGIC_MCP_BUNDLED_VERSION
  return readJson('../package.json').version
}

/** The tool list shipped with the WireMagic build running this entry, if it has one. */
function readAppCatalog() {
  const file = appCatalogPath(process.execPath, process.platform)
  if (!file) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** The package's own catalog, or null when it is not beside this file (a single-file build). */
function readPackageCatalog() {
  try {
    return readJson('../catalog/catalog.json')
  } catch {
    return null
  }
}

/**
 * The tool list this entry offers while the app is not running. Inside the app it is the catalog the
 * app was built with, else the package's own; an empty list would leave an agent nothing to call,
 * so nothing would ever wake the app. Through npx the package catalog must be there.
 */
export function offlineCatalog({ inApp, appCatalog, packageCatalog }) {
  if (!inApp) return packageCatalog
  return appCatalog ?? packageCatalog ?? { tools: [] }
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

  // Run by WireMagic itself, the entry uses that app's own tool list and may open it on demand.
  const waker = createAppWaker()
  // Inside the app, the catalog it was built with sits beside this entry; without it the tool list
  // simply waits for the app. Through npx, the package ships its own.
  const catalog = offlineCatalog({
    inApp: waker !== null,
    appCatalog: waker ? readAppCatalog() : null,
    packageCatalog: waker ? readPackageCatalog() : readJson('../catalog/catalog.json')
  })
  const proxy = createProxy({ env: process.env, catalog, version: entryVersion(), waker })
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
