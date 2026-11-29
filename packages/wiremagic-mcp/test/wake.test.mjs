import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  appCatalogPath,
  createAppWaker,
  entryBelongsToApp,
  runsOnWireMagic,
  wakeEnvironment,
  wakeTarget
} from '../src/wake.mjs'
import { offlineCatalog } from '../src/main.mjs'

const APP_ENV = { ELECTRON_RUN_AS_NODE: '1' }
const ELECTRON = { node: '22.22.1', electron: '39.8.10' }
const MAC_EXEC = '/Applications/WireMagic.app/Contents/MacOS/WireMagic'
const MAC_ENTRY = '/Applications/WireMagic.app/Contents/Resources/agent-bridge/wiremagic-mcp.mjs'
const LINUX_EXEC = '/opt/WireMagic/wiremagic'
const LINUX_ENTRY = '/opt/WireMagic/resources/agent-bridge/wiremagic-mcp.mjs'

function recorder() {
  const calls = []
  const spawn = (command, args, options) => {
    calls.push({ command, args, options })
    return { on() {}, unref() {} }
  }
  return { calls, spawn }
}

describe('wake', () => {
  it('only wakes from WireMagic itself, never from npx', () => {
    assert.equal(runsOnWireMagic(APP_ENV, ELECTRON), true)
    assert.equal(runsOnWireMagic({}, ELECTRON), false)
    assert.equal(runsOnWireMagic(APP_ENV, { node: '22.11.0' }), false)
    assert.equal(
      createAppWaker({ env: {}, execPath: MAC_EXEC, entryPath: MAC_ENTRY, platform: 'darwin', versions: { node: '22' } }),
      null
    )
  })

  it('wakes only the app that ships this entry in its own resources', () => {
    assert.equal(entryBelongsToApp(MAC_ENTRY, MAC_EXEC, 'darwin'), true)
    assert.equal(entryBelongsToApp(LINUX_ENTRY, LINUX_EXEC, 'linux'), true)
    assert.equal(
      entryBelongsToApp(
        'c:\\program files\\wiremagic\\RESOURCES\\agent-bridge\\wiremagic-mcp.mjs',
        'C:\\Program Files\\WireMagic\\WireMagic.exe',
        'win32'
      ),
      true
    )
    // Another Electron app running WireMagic's entry, or the entry anywhere else, never wakes.
    const other = { env: APP_ENV, versions: ELECTRON, platform: 'linux', spawn: recorder().spawn }
    assert.equal(createAppWaker({ ...other, execPath: '/opt/Other/other', entryPath: LINUX_ENTRY }), null)
    assert.equal(
      createAppWaker({ ...other, execPath: LINUX_EXEC, entryPath: '/home/a/node_modules/@wiremagic/mcp/src/wake.mjs' }),
      null
    )
    assert.equal(entryBelongsToApp('/opt/WireMagic/resources/elsewhere/wiremagic-mcp.mjs', LINUX_EXEC, 'linux'), false)
  })

  it('reads the catalog the app was built with beside the entry', () => {
    assert.equal(appCatalogPath(MAC_EXEC, 'darwin'), '/Applications/WireMagic.app/Contents/Resources/agent-bridge/catalog.json')
    assert.equal(appCatalogPath(LINUX_EXEC, 'linux'), '/opt/WireMagic/resources/agent-bridge/catalog.json')
    assert.equal(appCatalogPath('/usr/local/bin/node', 'darwin'), null)
  })

  it('opens the running app bundle in the background with /usr/bin/open on macOS', () => {
    const { calls, spawn } = recorder()
    const waker = createAppWaker({
      env: { ...APP_ENV, PATH: '/tmp/evil:/usr/bin', HOME: '/Users/a' },
      execPath: MAC_EXEC,
      entryPath: MAC_ENTRY,
      platform: 'darwin',
      versions: ELECTRON,
      spawn
    })
    assert.equal(waker.launch(), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].command, '/usr/bin/open')
    assert.deepEqual(calls[0].args, ['-g', '-a', '/Applications/WireMagic.app', '--args', '--agent-wake'])
    assert.equal(calls[0].options.shell, false)
    assert.equal(calls[0].options.detached, true)
    assert.equal(calls[0].options.stdio, 'ignore')
  })

  it('starts the running executable directly on Windows and Linux', () => {
    assert.deepEqual(wakeTarget('C:\\Users\\a\\AppData\\Local\\Programs\\WireMagic\\WireMagic.exe', 'win32'), {
      command: 'C:\\Users\\a\\AppData\\Local\\Programs\\WireMagic\\WireMagic.exe',
      args: ['--agent-wake']
    })
    assert.deepEqual(wakeTarget(LINUX_EXEC, 'linux'), {
      command: LINUX_EXEC,
      args: ['--agent-wake']
    })
  })

  it('refuses executables it cannot place safely', () => {
    assert.equal(wakeTarget('/usr/local/bin/node', 'darwin'), null)
    assert.equal(wakeTarget('relative/WireMagic', 'linux'), null)
    assert.equal(wakeTarget('/tmp/.mount_WireMaXYZ/wiremagic', 'linux'), null)
    assert.equal(wakeTarget(LINUX_EXEC, 'linux', { APPIMAGE: '/home/a/WireMagic.AppImage' }), null)
    assert.equal(wakeTarget(MAC_EXEC, 'freebsd'), null)
  })

  it('passes only allowlisted variables, and stops Node from handing coverage settings on', () => {
    const env = {
      HOME: '/Users/a',
      PATH: '/usr/bin',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--require /tmp/x.js',
      NODE_DEBUG: 'http',
      NODE_V8_COVERAGE: '/tmp/sentinel-coverage',
      WIREMAGIC_DESIGN_MCP: '1',
      WIREMAGIC_DESIGN_MCP_TOKEN: 'sentinel-token',
      WIREMAGIC_MCP_CONFIG: '{"headers":{"Authorization":"Bearer sentinel-token"}}',
      OPENAI_API_KEY: 'sk-sentinel'
    }
    const result = wakeEnvironment(env, 'darwin')
    assert.deepEqual(Object.keys(result).sort(), ['HOME', 'LANG', 'LC_ALL', 'NODE_V8_COVERAGE', 'PATH'])
    // Node propagates NODE_V8_COVERAGE to children unless it is set to an empty string.
    assert.equal(result.NODE_V8_COVERAGE, '')
    assert.equal(JSON.stringify(wakeEnvironment(env, 'win32')).includes('sentinel'), false)
    assert.equal(JSON.stringify(wakeEnvironment(env, 'linux')).includes('sentinel'), false)
  })

  it('launches once while a start may still be under way, and again once the app was reached', () => {
    const { calls, spawn } = recorder()
    let clock = 1_000
    const waker = createAppWaker({
      env: APP_ENV,
      execPath: LINUX_EXEC,
      entryPath: LINUX_ENTRY,
      platform: 'linux',
      versions: ELECTRON,
      spawn,
      now: () => clock
    })
    assert.equal(waker.launch(), true)
    // A slow first start: a call 16 s later still waits for it instead of starting the app again.
    clock += 16_000
    assert.equal(waker.launch(), false)
    clock += 45_000
    assert.equal(waker.launch(), true)
    // The app answered, then quit: the next call starts it at once.
    waker.reached()
    clock += 1_000
    assert.equal(waker.launch(), true)
    assert.equal(calls.length, 3)
  })

  it('offers a tool list while the app is closed, falling back to the package catalog inside the app', () => {
    const app = { tools: [{ name: 'from_app' }] }
    const pkg = { tools: [{ name: 'from_package' }] }
    assert.equal(offlineCatalog({ inApp: true, appCatalog: app, packageCatalog: pkg }), app)
    assert.equal(offlineCatalog({ inApp: true, appCatalog: null, packageCatalog: pkg }), pkg)
    assert.deepEqual(offlineCatalog({ inApp: true, appCatalog: null, packageCatalog: null }), { tools: [] })
    assert.equal(offlineCatalog({ inApp: false, appCatalog: app, packageCatalog: pkg }), pkg)
  })
})

