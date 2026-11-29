/**
 * @file wake — Opens WireMagic when an agent's tool call finds it closed.
 * @module wiremagic-mcp
 *
 * Only the app that ships this very entry: the executable running it as Node
 * (`ELECTRON_RUN_AS_NODE=1`, as the app's one-click setup configures it) must hold the entry in its
 * own resources (`<resources>/agent-bridge/`), so nothing is looked up and no other program is ever
 * started. It is started without a shell, with `--agent-wake` (the app shows its window without
 * taking focus) and with an allowlisted environment, so development settings and the client's
 * credentials never reach it. Started through `npx`, the entry never wakes the app.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAC_OPEN = '/usr/bin/open'
const WAKE_ARGUMENT = '--agent-wake'
/**
 * One launch per wake: calls within a call's whole time limit wait for the same start instead of
 * starting the app again (a first start after install can take long). Reaching the app ends it.
 */
const RELAUNCH_GUARD_MS = 60_000
/** Where the app keeps this entry and its catalog, inside its resources. */
const ENTRY_DIRECTORY = 'agent-bridge'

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
  // Node hands NODE_V8_COVERAGE to every child even when the environment is replaced; an empty
  // value is its documented way to stop that.
  result.NODE_V8_COVERAGE = ''
  return result
}

/** The resources directory of the app whose executable this is, or null for an unexpected path. */
export function appResourcesDir(execPath, platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (typeof execPath !== 'string' || !paths.isAbsolute(execPath)) return null
  if (platform === 'darwin') {
    const macosDir = paths.dirname(execPath)
    const contents = paths.dirname(macosDir)
    if (paths.basename(macosDir) !== 'MacOS' || paths.basename(contents) !== 'Contents') return null
    if (!paths.dirname(contents).endsWith('.app')) return null
    return paths.join(contents, 'Resources')
  }
  if (platform === 'win32' || platform === 'linux') return paths.join(paths.dirname(execPath), 'resources')
  return null
}

/** True when this entry is the one the app at `execPath` ships, in its own resources. */
export function entryBelongsToApp(entryPath, execPath, platform) {
  const resources = appResourcesDir(execPath, platform)
  if (!resources || typeof entryPath !== 'string') return false
  const paths = platform === 'win32' ? path.win32 : path.posix
  const expected = paths.join(resources, ENTRY_DIRECTORY)
  const actual = paths.dirname(paths.normalize(entryPath))
  return platform === 'win32' ? actual.toLowerCase() === expected.toLowerCase() : actual === expected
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
 * The waker for this process, or null when this entry must not open the app (started by npx, run
 * by a program that does not ship this entry, an unexpected executable path, or an AppImage).
 */
export function createAppWaker({
  env = process.env,
  execPath = process.execPath,
  platform = process.platform,
  versions = process.versions,
  entryPath = fileURLToPath(import.meta.url),
  spawn = nodeSpawn,
  now = Date.now
} = {}) {
  if (!runsOnWireMagic(env, versions)) return null
  if (!entryBelongsToApp(entryPath, execPath, platform)) return null
  const target = wakeTarget(execPath, platform, env)
  if (!target) return null
  const childEnv = wakeEnvironment(env, platform)
  let launchedAt = -Infinity
  return {
    /** The app answered: a later quit can be woken again at once. */
    reached() {
      launchedAt = -Infinity
    },
    /** Starts the app unless a start is still under way; returns whether it started it now. */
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

/** Where a WireMagic build keeps the tool catalog it was built with: beside this entry. */
export function appCatalogPath(execPath, platform) {
  const resources = appResourcesDir(execPath, platform)
  if (!resources) return null
  const paths = platform === 'win32' ? path.win32 : path.posix
  return paths.join(resources, ENTRY_DIRECTORY, 'catalog.json')
}
