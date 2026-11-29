/**
 * @file upstream — One lazily established MCP session with the running WireMagic app.
 * @module wiremagic-mcp
 *
 * Owns: connecting on first need (one attempt shared by concurrent callers), the tool list of each
 * session, stale-result guards, deadlines, the replay rule, failure classification and bounded
 * close. Does not own: what the tools do. Results and protocol errors from the app pass through.
 *
 * A session is usable only after its handshake and its first tool list both finished within one
 * deadline. Results from a session that is no longer current are discarded.
 *
 * Replay rule: a call is sent again only when the app provably did not run it, that is when it
 * rejected the session as unknown (HTTP 404, checked before any tool runs). A timeout or a broken
 * connection after the request was sent means the outcome is unknown and is never retried here.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CallToolResultSchema,
  ErrorCode,
  ListToolsResultSchema,
  McpError,
  ToolListChangedNotificationSchema
} from '@modelcontextprotocol/sdk/types.js'
import { createDirectFetch } from './directFetch.mjs'

export const TIMEOUTS = Object.freeze({
  connectMs: 10_000,
  listProbeMs: 3_000,
  // Above the app's own 15 s bridge timeout, so the app's timeout result arrives first.
  callMs: 60_000,
  closeMs: 2_000,
  // While a woken app starts: how often to try opening a session.
  wakePollMs: 500
})

// Headers the SDK itself sets, plus the one credential header this entry adds.
/** The request _meta key WireMagic reads this call's deadline from (epoch ms). */
export const DEADLINE_META_KEY = 'wiremagic.ai/deadline'

const ALLOWED_HEADERS = new Set([
  'accept',
  'content-type',
  'mcp-session-id',
  'mcp-protocol-version',
  'last-event-id',
  'authorization'
])

const NOT_REACHABLE = new Set(['ECONNREFUSED', 'EADDRNOTAVAIL', 'EHOSTUNREACH', 'ENETUNREACH'])

/** A failure this entry reports with one of its fixed diagnostic codes. */
/** The app answered with a redirect. Redirects are never followed, so no request is ever sent twice. */
class RedirectRefused extends Error {
  constructor() {
    super('redirect refused')
    this.name = 'RedirectRefused'
  }
}

export class UpstreamFailure extends Error {
  constructor(code, { cause } = {}) {
    super(code, cause === undefined ? undefined : { cause })
    this.name = 'UpstreamFailure'
    this.code = code
  }
}

/** True when a connection was refused before any byte of a request was sent. */
export function refusedBeforeSend(error) {
  let current = error
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (typeof current.code === 'string' && NOT_REACHABLE.has(current.code)) return true
    current = current.cause
  }
  return false
}

/** A deadline passed; `deadline` says which one, since attempts are shared between callers. */
class DeadlineExceeded extends Error {
  constructor(deadline) {
    super('deadline exceeded')
    this.deadline = deadline
  }
}

function networkCode(error) {
  let current = error
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (typeof current.code === 'string') return current.code
    current = current.cause
  }
  return null
}

function httpFailure(status) {
  if (status === 401) return 'WM_TOKEN_REJECTED'
  if (status === 403) return 'WM_FORBIDDEN'
  if (status === 502 || status === 503 || status === 504) return 'WM_APP_BUSY'
  return 'WM_UPSTREAM_ERROR'
}

/** Classifies a failure while connecting; nothing has run in the app at that point. */
export function classifyConnectFailure(error) {
  if (error instanceof UpstreamFailure) return error.code
  if (error instanceof RedirectRefused) return 'WM_UPSTREAM_ERROR'
  if (error instanceof DeadlineExceeded) return 'WM_APP_BUSY'
  if (error instanceof StreamableHTTPError) return httpFailure(error.code)
  if (error instanceof McpError && error.code === ErrorCode.RequestTimeout) return 'WM_APP_BUSY'
  if (NOT_REACHABLE.has(networkCode(error))) return 'WM_APP_NOT_RUNNING'
  return 'WM_APP_NOT_RUNNING'
}

/**
 * Classifies a failure of a forwarded call. Returns 'retry-session' only for a proven pre-dispatch
 * rejection; returns 'forward' for the app's own protocol errors, which go to the client unchanged.
 */
export function classifyCallFailure(error) {
  if (error instanceof UpstreamFailure) return error.code
  // The request reached the app; whatever it did with it is unknown, and it is not sent again.
  if (error instanceof RedirectRefused) return 'WM_OUTCOME_UNKNOWN'
  if (error instanceof StreamableHTTPError) {
    if (error.code === 404) return 'retry-session'
    if (error.code === 401 || error.code === 403) return httpFailure(error.code)
    return 'WM_OUTCOME_UNKNOWN'
  }
  if (error instanceof McpError) {
    if (error.code === ErrorCode.RequestTimeout || error.code === ErrorCode.ConnectionClosed) {
      return 'WM_OUTCOME_UNKNOWN'
    }
    return 'forward'
  }
  if (NOT_REACHABLE.has(networkCode(error))) return 'WM_APP_NOT_RUNNING'
  return 'WM_OUTCOME_UNKNOWN'
}

/** Rejects with DeadlineExceeded at `deadline` (epoch ms); never later. */
function beforeDeadline(promise, deadline) {
  const remaining = deadline - Date.now()
  if (remaining <= 0) {
    // The work may already be running; its own failure must not go unobserved.
    promise.catch(() => {})
    return Promise.reject(new DeadlineExceeded(deadline))
  }
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineExceeded(deadline)), remaining)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** Rejects with `failure` as soon as `signal` aborts; the work itself may go on unobserved. */
function untilAborted(promise, signal, failure) {
  if (!signal) return promise
  if (signal.aborted) {
    promise.catch(() => {})
    return Promise.reject(failure())
  }
  let onAbort
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(failure())
    signal.addEventListener('abort', onAbort, { once: true })
  })
  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener('abort', onAbort))
}

/**
 * Creates the connection manager for one validated `{ endpoint, authorization }` pair.
 * `onToolsUpdated(tools)` runs whenever the current session's tool list changes.
 */
export function createUpstream({
  endpoint,
  authorization,
  clientVersion,
  onToolsUpdated = () => {},
  fetchImpl,
  timeouts = TIMEOUTS,
  waker = null
}) {
  const endpointHref = new URL(endpoint).href
  const baseFetch = fetchImpl ?? createDirectFetch(endpoint)
  let generation = 0
  let current = null
  let connecting = null
  let closed = false

  const guardedFetch = (url, init = {}) => {
    const href = url instanceof URL ? url.href : typeof url === 'string' ? new URL(url).href : url.url
    if (href !== endpointHref) return Promise.reject(new UpstreamFailure('WM_UPSTREAM_ERROR'))
    const headers = new Headers()
    for (const [name, value] of new Headers(init.headers ?? {})) {
      if (ALLOWED_HEADERS.has(name.toLowerCase())) headers.set(name, value)
    }
    return baseFetch(href, { ...init, headers, redirect: 'error' }).then(async (response) => {
      // The SDK follows same-origin redirects itself, which would resend the request; refuse them here.
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => {})
        throw new RedirectRefused()
      }
      return response
    })
  }

  async function shutdown(session) {
    if (!session || session.shutdownStarted) return
    session.shutdownStarted = true
    try {
      // Ending the session politely is best effort and bounded.
      await beforeDeadline(session.transport.terminateSession(), Date.now() + timeouts.closeMs)
    } catch {
      // An app that does not answer must not keep this entry waiting.
    } finally {
      // Closing the client aborts the transport, including a hanging request.
      await beforeDeadline(session.client.close(), Date.now() + timeouts.closeMs).catch(() => {})
    }
  }

  /**
   * Takes a session out of use. A session the app no longer knows (404) is closed only after its
   * other in-flight requests have their own answers, so each of them can prove it did not run;
   * any other failure closes it at once, which also ends requests whose outcome is already unknown.
   */
  function retire(session, { waitForInflight }) {
    if (!session) return
    if (current === session) current = null
    if (!waitForInflight || session.inflight === 0) void shutdown(session)
    else session.retiring = true
  }

  async function track(session, run) {
    session.inflight += 1
    try {
      return await run()
    } finally {
      session.inflight -= 1
      if (session.retiring && session.inflight === 0) void shutdown(session)
    }
  }

  async function listOn(session, deadline) {
    const tools = []
    let cursor
    do {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new DeadlineExceeded(deadline)
      const page = await track(session, () =>
        session.client.request(
          { method: 'tools/list', params: cursor ? { cursor } : {} },
          ListToolsResultSchema,
          { timeout: remaining }
        )
      )
      tools.push(...page.tools)
      cursor = page.nextCursor
    } while (cursor)
    return tools
  }

  /**
   * Starts reading `session`'s tool list. Only the newest read started on a session may replace
   * its cached list; `announce` also reports that list through `onToolsUpdated`.
   */
  function startRead(session, deadline, { announce }) {
    const sequence = (session.refreshSequence += 1)
    const promise = listOn(session, deadline).then((tools) => {
      if (current === session && sequence === session.refreshSequence) {
        session.tools = tools
        if (announce) onToolsUpdated(tools)
      }
      return tools
    })
    // Every waiter handles a failure itself; a read nobody waits for any more must not be reported
    // as an unhandled rejection.
    promise.catch(() => {})
    let markSuperseded = () => {}
    const superseded = new Promise((resolve) => {
      markSuperseded = resolve
    })
    session.latestRead?.markSuperseded()
    session.latestRead = { sequence, promise, superseded, markSuperseded }
    return session.latestRead
  }

  /**
   * `session`'s tool list as read now or later. As soon as a newer read of the same session starts,
   * waits for that read instead, whatever becomes of the older one: concurrent callers converge on
   * one answer, and a superseded read that fails or hangs decides nothing. Rejects when the newest
   * read fails, or at `deadline`.
   */
  async function newestTools(session, deadline, { announce }) {
    startRead(session, deadline, { announce })
    for (;;) {
      const read = session.latestRead
      const outcome = await beforeDeadline(
        Promise.race([
          read.promise.then(
            (tools) => ({ tools }),
            (error) => ({ error })
          ),
          read.superseded.then(() => ({ superseded: true }))
        ]),
        deadline
      )
      if (outcome.superseded || read !== session.latestRead) continue
      if (outcome.error) throw outcome.error
      return outcome.tools
    }
  }

  function refresh(session) {
    // A later list or call reports any failure.
    startRead(session, Date.now() + timeouts.callMs, { announce: true })
  }

  function startAttempt() {
    const sessionGeneration = ++generation
    const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { Authorization: authorization } },
      fetch: guardedFetch,
      reconnectionOptions: {
        initialReconnectionDelay: 1_000,
        maxReconnectionDelay: 30_000,
        reconnectionDelayGrowFactor: 1.5,
        maxRetries: 0
      }
    })
    const client = new Client({ name: 'wiremagic-mcp', version: clientVersion })
    const session = {
      generation: sessionGeneration,
      client,
      transport,
      tools: null,
      refreshSequence: 0,
      latestRead: null,
      inflight: 0,
      retiring: false,
      shutdownStarted: false
    }
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      if (current === session) void refresh(session)
    })
    client.onclose = () => {
      if (current === session) current = null
    }
    const deadline = Date.now() + timeouts.connectMs
    const promise = (async () => {
      try {
        // The whole handshake, including the initialized notification, and the first tool list
        // share one deadline.
        await beforeDeadline(client.connect(transport, { timeout: timeouts.connectMs }), deadline)
        session.tools = await beforeDeadline(listOn(session, deadline), deadline)
      } catch (error) {
        void shutdown(session)
        throw new UpstreamFailure(classifyConnectFailure(error), { cause: error })
      }
      if (closed || sessionGeneration !== generation) {
        void shutdown(session)
        throw new UpstreamFailure('WM_APP_NOT_RUNNING')
      }
      current = session
      onToolsUpdated(session.tools)
      return session
    })()
    connecting = { session, promise }
    promise.then(
      () => {
        if (connecting?.session === session) connecting = null
      },
      () => {
        if (connecting?.session === session) connecting = null
      }
    )
    return promise
  }

  /** The current session, connecting first if needed; waits at most until `deadline`. */
  async function connect(deadline = Date.now() + timeouts.connectMs) {
    if (closed) throw new UpstreamFailure('WM_APP_NOT_RUNNING')
    if (current) return current
    const promise = connecting ? connecting.promise : startAttempt()
    try {
      return await beforeDeadline(promise, deadline)
    } catch (error) {
      throw error instanceof UpstreamFailure
        ? error
        : new UpstreamFailure(classifyConnectFailure(error), { cause: error })
    }
  }

  /**
   * The current session's tool list within `waitMs`, refreshed from the app when possible. A list
   * from a session that stopped being current while it was read is never returned.
   */
  async function listTools(waitMs = timeouts.connectMs) {
    const deadline = Date.now() + waitMs
    // Listing has no side effects, so it may be read again from whichever session is current.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await connect(deadline)
      try {
        // The client receives this list as the answer; it needs no separate announcement.
        const tools = await newestTools(session, deadline, { announce: false })
        if (current === session) return tools
      } catch (error) {
        const failure = classifyCallFailure(error)
        if (failure !== 'forward' && !(error instanceof DeadlineExceeded) && current === session) {
          retire(session, { waitForInflight: failure === 'retry-session' })
        }
        if (current === session && session.tools) return session.tools
        if (Date.now() < deadline) continue
        throw new UpstreamFailure('WM_APP_BUSY')
      }
      if (Date.now() >= deadline) break
    }
    throw new UpstreamFailure('WM_APP_BUSY')
  }

  /**
   * The current session if the app offers `name` there, otherwise null. A miss is confirmed against
   * the newest list of whichever session is current; a list from a session that was replaced while
   * it was read is discarded and the current one is read instead. Failing to read is reported as
   * a failure, never as absence.
   */
  async function confirmAvailable(session, name) {
    if (session.tools.some((tool) => tool.name === name)) return session
    const deadline = Date.now() + timeouts.connectMs
    let target = session
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let tools
      try {
        tools = await newestTools(target, deadline, { announce: true })
      } catch (error) {
        // Reading a list has no side effects: nothing was sent that could still run, so a slow or
        // broken read means the app is busy, never that an outcome is unknown.
        if (error instanceof DeadlineExceeded) throw new UpstreamFailure('WM_APP_BUSY')
        const failure = classifyCallFailure(error)
        if (failure === 'forward') throw new UpstreamFailure('WM_UPSTREAM_ERROR')
        const listFailure = failure === 'WM_OUTCOME_UNKNOWN' ? 'WM_APP_BUSY' : failure
        if (current === target) retire(target, { waitForInflight: failure === 'retry-session' })
        if (failure !== 'retry-session' && current === null) {
          throw new UpstreamFailure(listFailure, { cause: error })
        }
        target = await connect(deadline)
        if (target.tools.some((tool) => tool.name === name)) return target
        continue
      }
      if (current !== target) {
        // Replaced while this list was read: decide on the current session instead.
        target = await connect(deadline)
        if (target.tools.some((tool) => tool.name === name)) return target
        continue
      }
      return tools.some((tool) => tool.name === name) ? target : null
    }
    throw new UpstreamFailure('WM_APP_BUSY')
  }

  /** Starts the app and waits until it accepts a session; nothing has been sent yet. */
  /**
   * A call that was cancelled or ran out of time is never sent, and never starts the app. `code`
   * says what held it up: the app not running, a start that did not finish, or a busy app.
   */
  const notSent = (code) => () => new UpstreamFailure(code)

  /** Throws `code` when the client gave up on this call or its time ran out. */
  function stillWanted(deadline, signal, code) {
    if (signal?.aborted || Date.now() >= deadline) throw notSent(code)()
  }

  async function waitForWokenApp(deadline, signal) {
    // A call the client already gave up never starts the app; the app was found not running.
    stillWanted(deadline, signal, 'WM_APP_NOT_RUNNING')
    waker.launch()
    for (;;) {
      stillWanted(deadline, signal, 'WM_APP_WAKE_TIMEOUT')
      try {
        await untilAborted(
          connect(Math.min(deadline, Date.now() + timeouts.connectMs)),
          signal,
          notSent('WM_APP_WAKE_TIMEOUT')
        )
        waker.reached?.()
        return
      } catch (error) {
        if (!refusedBeforeSend(error)) {
          // Stopped by this call's own deadline: the start did not finish in time. Judged by the
          // deadline the error names, not by the clock (a timer may fire a millisecond before
          // Date.now() reaches it) and not by any deadline: an attempt this wait joined may carry
          // another caller's, earlier one, and then the app is busy, not still starting.
          const stoppedByCallDeadline =
            error?.cause instanceof DeadlineExceeded && error.cause.deadline === deadline
          if (stoppedByCallDeadline) throw notSent('WM_APP_WAKE_TIMEOUT')()
          throw error
        }
      }
      const pause = Math.min(timeouts.wakePollMs ?? 500, Math.max(0, deadline - Date.now()))
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
  }

  async function callTool(params, signal) {
    // One deadline for the whole call: waking the app, waiting for it and the request itself.
    const deadline = Date.now() + timeouts.callMs
    let woke = false
    // Reaching the app after a wake means a later hold-up is a busy app, not an unfinished start.
    let reached = false
    const canWake = (error) => waker !== null && !woke && refusedBeforeSend(error)
    for (let attempt = 0; ; attempt += 1) {
      // Out of time after a wake that has not reached the app yet: the start did not finish.
      // Otherwise the app is running but busy. Decided at each check, as `reached` changes.
      const heldUp = () => (woke && !reached ? 'WM_APP_WAKE_TIMEOUT' : 'WM_APP_BUSY')
      let session
      try {
        stillWanted(deadline, signal, heldUp())
        const connected = await untilAborted(
          connect(Math.min(deadline, Date.now() + timeouts.connectMs)),
          signal,
          notSent(heldUp())
        )
        reached = true
        waker?.reached?.()
        session = await untilAborted(confirmAvailable(connected, params.name), signal, notSent(heldUp()))
      } catch (error) {
        if (!canWake(error)) throw error
        woke = true
        await waitForWokenApp(deadline, signal)
        // It returns only once connected: the start finished, so later hold-ups are a busy app.
        reached = true
        continue
      }
      if (!session) throw new UpstreamFailure('WM_TOOL_UNAVAILABLE')
      // Checked right before sending: a refresh or a wake may have used up the time, or the client
      // may have cancelled meanwhile. Nothing reaches the app then.
      stillWanted(deadline, signal, heldUp())
      try {
        // The app stops waiting for its canvas before this deadline and never sends the call after it.
        const sent = { ...params, _meta: { ...params._meta, [DEADLINE_META_KEY]: deadline } }
        return await track(session, () =>
          session.client.request({ method: 'tools/call', params: sent }, CallToolResultSchema, {
            timeout: Math.max(1, deadline - Date.now()),
            signal
          })
        )
      } catch (error) {
        // The client cancelled: the session is still good, and the app may finish the work.
        if (signal?.aborted) throw new UpstreamFailure('WM_OUTCOME_UNKNOWN')
        const failure = classifyCallFailure(error)
        if (failure === 'forward') throw error
        retire(session, { waitForInflight: failure === 'retry-session' })
        if (canWake(error)) {
          // Refused before anything was sent: the app quit since this session opened.
          woke = true
          await waitForWokenApp(deadline, signal)
          reached = true
          continue
        }
        if (failure === 'retry-session' && attempt === 0) continue
        throw new UpstreamFailure(failure === 'retry-session' ? 'WM_UPSTREAM_ERROR' : failure)
      }
    }
  }

  async function close() {
    closed = true
    generation += 1
    const sessions = [current, connecting?.session].filter(Boolean)
    current = null
    connecting = null
    await Promise.all(sessions.map((session) => shutdown(session)))
    baseFetch.destroy?.()
  }

  return {
    connect,
    listTools,
    callTool,
    close,
    get connected() {
      return current !== null
    },
    get tools() {
      return current?.tools ?? null
    }
  }
}
