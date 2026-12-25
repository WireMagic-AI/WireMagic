import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DIAGNOSTICS } from '../src/diagnostics.mjs'

// The app's English labels (WireMagic 1.3.0, app/src/shared/locales/en.json). "Set up" is the start
// of a label that ends with the client's name.
const APP_LABELS = new Set([
  'Connect agent',
  'Connect a client',
  'Agent Bridge (MCP)',
  'Other',
  'Enable local connection',
  'Copy connection config',
  'Set up',
  'Access permission',
  'Allow editing'
])

test('every quoted name in a message is a label the app shows', () => {
  const quoted = Object.values(DIAGNOSTICS).flatMap((text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]))
  assert.deepEqual([...new Set(quoted)].filter((name) => !APP_LABELS.has(name)), [])
  assert.deepEqual([...APP_LABELS].filter((name) => !quoted.includes(name)), [])
})

test('a rejected token is explained in the words of the app\'s own 401', () => {
  // KEY_REJECTED_MESSAGE in WireMagic 1.3.0, app/src/main/designMcp/httpServer.ts.
  assert.equal(
    DIAGNOSTICS.WM_TOKEN_REJECTED,
    'WireMagic did not accept this connection key (bearer token). It was replaced, or it belongs to another ' +
      'WireMagic build using this port. In WireMagic, open Settings > Agent Bridge, choose this agent client and ' +
      'press Configure (or Copy connection config and add it to the client), then restart the agent client.'
  )
})
