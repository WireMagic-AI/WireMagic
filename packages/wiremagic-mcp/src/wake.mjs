/**
 * @file wake — Opens WireMagic when an agent's tool call finds it closed.
 * @module wiremagic-mcp
 *
 * Only when this entry runs on WireMagic's own executable (`ELECTRON_RUN_AS_NODE=1`, as the app's
 * one-click setup configures it): the app to open is then the executable already running this
 * code, so nothing is looked up. It is started without a shell, with `--agent-wake` (the app shows
 * its window without taking focus) and with an allowlisted environment, so development settings
 * and the client's credentials never reach it. Started through `npx`, the entry never wakes the app.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import path from 'node:path'

const MAC_OPEN = '/usr/bin/open'
const WAKE_ARGUMENT = '--agent-wake'
/** One launch per wake: further calls within this window wait for the same start. */
const RELAUNCH_GUARD_MS = 15_000

const ENV_ALLOWLIST = {
  darwin: ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'LANG'],
  linux: [
    'HOME',
    'USER',
    'LOGNAME',
    'PATH',
    'SHELL',
    'TMPDIR',
    'LANG',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'XAUTHORITY',
    'XDG_RUNTIME_DIR',
    'XDG_SESSION_TYPE',
    'XDG_CURRENT_DESKTOP',
    'XDG_DATA_DIRS',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'DBUS_SESSION_BUS_ADDRESS'
  ],
  win32: [
    'SystemRoot',
    'SYSTEMROOT',
    'windir',
    'SystemDrive',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'TEMP',
    'TMP',
    'PATH',
    'Path',
    'PATHEXT',
    'HOMEDRIVE',
    'HOMEPATH',
    'USERNAME',
    'USERDOMAIN',
    'ProgramFiles',
    'ProgramData',
    'ComSpec',
    'OS',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS'
  ]
}

/** The environment the woken app receives: allowlisted names only, locale variables on Unix. */
export function wakeEnvironment(env, platform) {
  const allowed = new Set(ENV_ALLOWLIST[platform] ?? [])
  const result = {}
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string') continue
    const locale = platform !== 'win32' && /^LC_[A-Z_]+$/.test(name)
    if (allowed.has(name) || locale) result[name] = value
  }
  return result
}

/** How to open the app that is running this entry, or null when it cannot be done safely. */
export function wakeTarget(execPath, platform, env = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (typeof execPath !== 'string' || !paths.isAbsolute(execPath)) return null
  if (platform === 'darwin') {
    const macosDir = paths.dirname(execPath)
    const contents = paths.dirname(macosDir)
    const bundle = paths.dirname(contents)
    if (paths.basename(macosDir) !== 'MacOS' || paths.basename(contents) !== 'Contents') return null
    if (!bundle.endsWith('.app')) return null
    return { command: MAC_OPEN, args: ['-g', '-a', bundle, '--args', WAKE_ARGUMENT] }
  }
  if (platform === 'win32') return { command: execPath, args: [WAKE_ARGUMENT] }
  if (platform === 'linux') {
    // An AppImage runs from a temporary mount that is gone once the app quits.
    if (env.APPIMAGE || execPath.includes('/.mount_')) return null
    return { command: execPath, args: [WAKE_ARGUMENT] }
  }
  return null
}

/** True only when this process is WireMagic's own executable running as Node. */
export function runsOnWireMagic(env, versions) {
  return env.ELECTRON_RUN_AS_NODE === '1' && typeof versions?.electron === 'string'
}

/**
 * The waker for this process, or null when this entry must not open the app (started by npx,
 * an unexpected executable path, or an AppImage).
 */
export function createAppWaker({
  env = process.env,
  execPath = process.execPath,
  platform = process.platform,
  versions = process.versions,
  spawn = nodeSpawn,
  now = Date.now
} = {}) {
  if (!runsOnWireMagic(env, versions)) return null
  const target = wakeTarget(execPath, platform, env)
  if (!target) return null
  const childEnv = wakeEnvironment(env, platform)
  let launchedAt = -Infinity
  return {
    /** Starts the app unless it was started moments ago; returns whether it started it now. */
    launch() {
      const at = now()
      if (at - launchedAt < RELAUNCH_GUARD_MS) return false
      launchedAt = at
      const child = spawn(target.command, target.args, {
        env: childEnv,
        stdio: 'ignore',
        detached: true,
        shell: false,
        windowsHide: false
      })
      child.on?.('error', () => {})
      child.unref?.()
      return true
    }
  }
}

/** Where a WireMagic build keeps its own tool catalog, next to its resources. */
export function appCatalogPath(execPath, platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (typeof execPath !== 'string' || !paths.isAbsolute(execPath)) return null
  if (platform === 'darwin') {
    return paths.join(paths.dirname(paths.dirname(execPath)), 'Resources', 'agent-bridge-catalog.json')
  }
  return paths.join(paths.dirname(execPath), 'resources', 'agent-bridge-catalog.json')
}
