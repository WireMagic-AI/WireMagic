/**
 * @file diagnostics — Fixed codes and guidance for failures the entry itself produces.
 * @module wiremagic-mcp
 *
 * Owns: every message this entry writes to stderr or returns as its own tool error. These carry
 * a fixed code and fixed text only: never raw exceptions, headers, tokens, tool arguments,
 * project paths or previews. Tool results that come from the WireMagic app are not produced here;
 * they are forwarded unchanged by the proxy.
 */

const SETUP =
  'In WireMagic choose "Connect your AI agent", pick "Other" and press "Copy connection config". ' +
  'Paste it into this client\'s WIREMAGIC_MCP_CONFIG setting, in your user-level configuration ' +
  '(not a project file that may be committed), then restart this MCP server.'

export const DIAGNOSTICS = Object.freeze({
  WM_NOT_CONFIGURED: `WireMagic is not configured for this client. ${SETUP}`,
  WM_CONFIG_INVALID:
    'The WireMagic connection setting is not valid. Use either WIREMAGIC_MCP_CONFIG with the text ' +
    'copied from WireMagic, or both WIREMAGIC_MCP_URL (http://127.0.0.1:<port>/mcp) and ' +
    `WIREMAGIC_MCP_TOKEN, not both forms. ${SETUP}`,
  WM_APP_NOT_RUNNING:
    'WireMagic is not running or its agent connection is turned off. Open WireMagic, choose ' +
    '"Connect your AI agent" and press "Turn on", then try again. Set this client up from that ' +
    'panel to let agents open WireMagic themselves.',
  WM_APP_WAKE_TIMEOUT:
    'WireMagic was opened but its agent connection did not come up in time. The call was not ' +
    'sent and the canvas is unchanged; try again once WireMagic is ready. If the agent ' +
    'connection is turned off, turn it on in WireMagic\'s "Connect your AI agent" panel.',
  WM_TOKEN_REJECTED:
    'WireMagic rejected this client\'s token, probably because it was regenerated. Copy a fresh ' +
    'connection config in WireMagic and update this client\'s setting.',
  WM_FORBIDDEN:
    'WireMagic refused the request. If the connection is read only, choose "Let it draw" in ' +
    'WireMagic\'s connect panel.',
  WM_APP_BUSY: 'WireMagic is busy or not ready yet. Try again in a moment.',
  WM_OUTCOME_UNKNOWN:
    'The request reached WireMagic but no reply arrived, so it may still complete. Read the ' +
    'current canvas state before deciding whether to retry.',
  WM_TOOL_UNAVAILABLE:
    'The running WireMagic does not offer this tool. It may be an older or newer version; list ' +
    'the tools again.',
  WM_UPSTREAM_ERROR: 'The connection to WireMagic failed unexpectedly. Try again.',
  WM_DEBUG_LOGGING_ON:
    'NODE_DEBUG is set for this MCP server. Node debug logging can print your canvas data and the ' +
    'connection token, so wiremagic-mcp does not start with it. Remove NODE_DEBUG from its environment.'
})

/** A tool result for a failure the entry produced itself. */
export function diagnosticResult(code) {
  const text = DIAGNOSTICS[code] ?? DIAGNOSTICS.WM_UPSTREAM_ERROR
  return { isError: true, content: [{ type: 'text', text: `[${code}] ${text}` }] }
}

function stderrLine(code) {
  return `wiremagic-mcp: ${DIAGNOSTICS[code] ? code : 'WM_UPSTREAM_ERROR'}\n`
}

/** Writes one fixed line to stderr. stdout is reserved for the MCP protocol. */
export function reportToStderr(code, stream = process.stderr) {
  stream.write(stderrLine(code))
}

let exiting = false

/**
 * Writes one fixed line to stderr and ends the process with exit code 1 once the line is written.
 * Exiting at once could drop the line while stderr is backed up; a stderr that nobody reads ends
 * the wait after a few seconds. Only the first call writes.
 */
export function reportAndExit(code, stream = process.stderr) {
  if (exiting) return
  exiting = true
  const exit = () => process.exit(1)
  setTimeout(exit, 5_000)
  try {
    stream.write(stderrLine(code), exit)
  } catch {
    exit()
  }
}
