import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createAppWaker, runsOnWireMagic, wakeEnvironment, wakeTarget } from '../src/wake.mjs'

const APP_ENV = { ELECTRON_RUN_AS_NODE: '1' }
const ELECTRON = { node: '22.22.1', electron: '39.8.10' }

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
      createAppWaker({ env: {}, execPath: '/Applications/WireMagic.app/Contents/MacOS/WireMagic', platform: 'darwin', versions: { node: '22' } }),
      null
    )
  })

  it('opens the running app bundle in the background with /usr/bin/open on macOS', () => {
    const { calls, spawn } = recorder()
    const waker = createAppWaker({
      env: { ...APP_ENV, PATH: '/tmp/evil:/usr/bin', HOME: '/Users/a' },
      execPath: '/Applications/WireMagic.app/Contents/MacOS/WireMagic',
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
    assert.deepEqual(wakeTarget('/opt/WireMagic/wiremagic', 'linux'), {
      command: '/opt/WireMagic/wiremagic',
      args: ['--agent-wake']
    })
  })

  it('refuses executables it cannot place safely', () => {
    assert.equal(wakeTarget('/usr/local/bin/node', 'darwin'), null)
    assert.equal(wakeTarget('relative/WireMagic', 'linux'), null)
    assert.equal(wakeTarget('/tmp/.mount_WireMaXYZ/wiremagic', 'linux'), null)
    assert.equal(wakeTarget('/opt/WireMagic/wiremagic', 'linux', { APPIMAGE: '/home/a/WireMagic.AppImage' }), null)
    assert.equal(wakeTarget('/Applications/WireMagic.app/Contents/MacOS/WireMagic', 'freebsd'), null)
  })

  it('passes only allowlisted variables: no run-as-node, debug, Electron or WireMagic settings', () => {
    const env = {
      HOME: '/Users/a',
      PATH: '/usr/bin',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--require /tmp/x.js',
      NODE_DEBUG: 'http',
      WIREMAGIC_DESIGN_MCP: '1',
      WIREMAGIC_DESIGN_MCP_TOKEN: 'sentinel-token',
      WIREMAGIC_MCP_CONFIG: '{"headers":{"Authorization":"Bearer sentinel-token"}}',
      OPENAI_API_KEY: 'sk-sentinel'
    }
    const result = wakeEnvironment(env, 'darwin')
    assert.deepEqual(Object.keys(result).sort(), ['HOME', 'LANG', 'LC_ALL', 'PATH'])
    assert.equal(JSON.stringify(wakeEnvironment(env, 'win32')).includes('sentinel'), false)
    assert.equal(JSON.stringify(wakeEnvironment(env, 'linux')).includes('sentinel'), false)
  })

  it('launches once per wake window', () => {
    const { calls, spawn } = recorder()
    let clock = 1_000
    const waker = createAppWaker({
      env: APP_ENV,
      execPath: '/opt/WireMagic/wiremagic',
      platform: 'linux',
      versions: ELECTRON,
      spawn,
      now: () => clock
    })
    assert.equal(waker.launch(), true)
    clock += 5_000
    assert.equal(waker.launch(), false)
    clock += 15_000
    assert.equal(waker.launch(), true)
    assert.equal(calls.length, 2)
  })
})
