import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readConnectionConfig } from '../src/config.mjs'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'
const ENDPOINT = 'http://127.0.0.1:14712/mcp'
const copied = (endpoint = ENDPOINT, authorization = `Bearer ${TOKEN}`) =>
  JSON.stringify({ endpoint, headers: { Authorization: authorization }, privateRpcEndpoint: 'http://evil.example/rpc' })

test('nothing configured', () => {
  assert.deepEqual(readConnectionConfig({}), { ok: false, code: 'WM_NOT_CONFIGURED' })
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_CONFIG: '  ' }), { ok: false, code: 'WM_NOT_CONFIGURED' })
})

test('the copied config is accepted and only endpoint and Authorization are used', () => {
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_CONFIG: copied() }), {
    ok: true,
    endpoint: ENDPOINT,
    authorization: `Bearer ${TOKEN}`
  })
})

test('URL and token pair, with or without the Bearer prefix', () => {
  for (const token of [TOKEN, `Bearer ${TOKEN}`]) {
    assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_URL: ENDPOINT, WIREMAGIC_MCP_TOKEN: token }), {
      ok: true,
      endpoint: ENDPOINT,
      authorization: `Bearer ${TOKEN}`
    })
  }
})

test('half a pair or both forms at once are invalid', () => {
  const invalid = { ok: false, code: 'WM_CONFIG_INVALID' }
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_URL: ENDPOINT }), invalid)
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_TOKEN: TOKEN }), invalid)
  assert.deepEqual(
    readConnectionConfig({ WIREMAGIC_MCP_CONFIG: copied(), WIREMAGIC_MCP_TOKEN: TOKEN }),
    invalid
  )
})

test('only the literal 127.0.0.1 endpoint form is accepted', () => {
  const rejected = [
    'http://localhost:14712/mcp',
    'http://[::1]:14712/mcp',
    'http://127.1:14712/mcp',
    'http://2130706433:14712/mcp',
    'http://0x7f.0.0.1:14712/mcp',
    'https://127.0.0.1:14712/mcp',
    'http://user:pass@127.0.0.1:14712/mcp',
    'http://127.0.0.1:14712/mcp?x=1',
    'http://127.0.0.1:14712/mcp#frag',
    'http://127.0.0.1:14712/mcp/',
    'http://127.0.0.1:14712/MCP',
    'http://127.0.0.1:14712/rpc',
    'http://127.0.0.1/mcp',
    'http://127.0.0.1:0/mcp',
    'http://127.0.0.1:65536/mcp',
    'http://127.0.0.1:014712/mcp',
    'http://127.0.0.1:14712/./mcp',
    'http://evil.example/mcp',
    ' http://127.0.0.1:14712/mcp'
  ]
  for (const endpoint of rejected) {
    assert.deepEqual(
      readConnectionConfig({ WIREMAGIC_MCP_CONFIG: copied(endpoint) }),
      { ok: false, code: 'WM_CONFIG_INVALID' },
      endpoint
    )
  }
  assert.equal(readConnectionConfig({ WIREMAGIC_MCP_CONFIG: copied('http://127.0.0.1:65535/mcp') }).ok, true)
})

test('malformed copies and tokens are invalid', () => {
  const invalid = { ok: false, code: 'WM_CONFIG_INVALID' }
  for (const text of ['not json', '[]', 'null', '{"endpoint":"http://127.0.0.1:14712/mcp"}', '{"headers":[]}']) {
    assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_CONFIG: text }), invalid, text)
  }
  for (const token of ['short', 'has space inside the token value', 'Bearer ', `Basic ${TOKEN}`]) {
    assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_URL: ENDPOINT, WIREMAGIC_MCP_TOKEN: token }), invalid, token)
  }
})

test('the split URL is matched exactly, and the copied header must carry Bearer', () => {
  const invalid = { ok: false, code: 'WM_CONFIG_INVALID' }
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_URL: ` ${ENDPOINT}`, WIREMAGIC_MCP_TOKEN: TOKEN }), invalid)
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_URL: `${ENDPOINT} `, WIREMAGIC_MCP_TOKEN: TOKEN }), invalid)
  assert.deepEqual(readConnectionConfig({ WIREMAGIC_MCP_CONFIG: copied(ENDPOINT, TOKEN) }), invalid)
  assert.equal(readConnectionConfig({ WIREMAGIC_MCP_URL: ENDPOINT, WIREMAGIC_MCP_TOKEN: TOKEN }).ok, true)
})
