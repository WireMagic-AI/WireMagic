/**
 * @file config — Reads the WireMagic connection from this MCP client's own configuration.
 * @module wiremagic-mcp
 *
 * Owns: the two accepted credential forms and the literal-loopback endpoint rule.
 * Does not own: reading files, the clipboard or other applications' settings (never done).
 */

export const CONFIG_ENV = 'WIREMAGIC_MCP_CONFIG'
export const URL_ENV = 'WIREMAGIC_MCP_URL'
export const TOKEN_ENV = 'WIREMAGIC_MCP_TOKEN'

// The app binds 127.0.0.1 only and advertises exactly this form. Anything else is refused,
// including localhost (name resolution), IPv6, other IPv4 spellings, credentials, queries,
// fragments and path variants.
const ENDPOINT_PATTERN = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/mcp$/
// Visible ASCII only; the app's own tokens are 43 base64url characters.
const TOKEN_PATTERN = /^[\x21-\x7E]{16,512}$/

function present(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function checkEndpoint(value) {
  if (typeof value !== 'string') return null
  const match = ENDPOINT_PATTERN.exec(value)
  if (!match) return null
  const port = Number(match[1])
  return port >= 1 && port <= 65535 ? value : null
}

// The copied config always carries `Bearer <token>`; only WIREMAGIC_MCP_TOKEN may omit the prefix.
function checkAuthorization(value, { prefixOptional }) {
  if (typeof value !== 'string') return null
  const hasPrefix = value.startsWith('Bearer ')
  if (!hasPrefix && !prefixOptional) return null
  const token = hasPrefix ? value.slice('Bearer '.length) : value
  return TOKEN_PATTERN.test(token) ? `Bearer ${token}` : null
}

function invalid() {
  return { ok: false, code: 'WM_CONFIG_INVALID' }
}

/**
 * Returns `{ ok: true, endpoint, authorization }` or `{ ok: false, code }`.
 * The endpoint and token are an indivisible pair: a token is never sent to a default address.
 */
export function readConnectionConfig(env) {
  const hasConfig = present(env[CONFIG_ENV])
  const hasUrl = present(env[URL_ENV])
  const hasToken = present(env[TOKEN_ENV])

  if (!hasConfig && !hasUrl && !hasToken) return { ok: false, code: 'WM_NOT_CONFIGURED' }
  if (hasConfig && (hasUrl || hasToken)) return invalid()

  let endpointValue
  let authorizationValue
  let prefixOptional = false
  if (hasConfig) {
    let parsed
    try {
      parsed = JSON.parse(env[CONFIG_ENV])
    } catch {
      return invalid()
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return invalid()
    const headers = parsed.headers
    if (headers === null || typeof headers !== 'object' || Array.isArray(headers)) return invalid()
    endpointValue = parsed.endpoint
    authorizationValue = headers.Authorization
  } else {
    if (!hasUrl || !hasToken) return invalid()
    endpointValue = env[URL_ENV]
    authorizationValue = env[TOKEN_ENV]
    prefixOptional = true
  }

  const endpoint = checkEndpoint(endpointValue)
  const authorization = checkAuthorization(authorizationValue, { prefixOptional })
  if (!endpoint || !authorization) return invalid()
  return { ok: true, endpoint, authorization }
}
