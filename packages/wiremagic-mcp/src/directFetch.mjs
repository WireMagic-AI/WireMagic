/**
 * @file directFetch — A fetch for the one loopback endpoint that never uses a proxy or follows redirects.
 * @module wiremagic-mcp
 *
 * Owns: every HTTP request to the WireMagic app. It opens a plain node:http connection to the
 * configured 127.0.0.1 port with its own agent, so no process-wide proxy dispatcher, proxy
 * environment variable or patched global agent can see the bearer token. node:http never follows
 * redirects. Responses are returned as WHATWG Response objects with streamed bodies.
 */
import http from 'node:http'
import { Readable } from 'node:stream'

/**
 * Creates a fetch-compatible function bound to one endpoint origin (`http://127.0.0.1:<port>`).
 * Any other URL is refused before a connection is attempted.
 */
export function createDirectFetch(endpoint) {
  const target = new URL(endpoint)
  const agent = new http.Agent({ keepAlive: true })

  const directFetch = (input, init = {}) =>
    new Promise((resolve, reject) => {
      const url = new URL(input instanceof URL ? input.href : typeof input === 'string' ? input : input.url)
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== target.port) {
        reject(new Error('refused: not the configured endpoint'))
        return
      }
      const signal = init.signal
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('aborted'))
        return
      }
      // Headers are set on the request after it is created, so they never appear in the request
      // options that node:http debug logging (NODE_DEBUG=http) prints.
      const headers = [...new Headers(init.headers ?? {})]
      const request = http.request(
        {
          agent,
          host: '127.0.0.1',
          port: Number(target.port),
          method: init.method ?? 'GET',
          path: `${url.pathname}${url.search}`
        },
        (response) => {
          const responseHeaders = new Headers()
          for (const [name, value] of Object.entries(response.headers)) {
            if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item)
            else if (value !== undefined) responseHeaders.set(name, value)
          }
          const status = response.statusCode ?? 502
          const nullBody = status === 204 || status === 304 || init.method === 'HEAD'
          if (nullBody) response.resume()
          resolve(
            new Response(nullBody ? null : Readable.toWeb(response), {
              status,
              statusText: response.statusMessage ?? '',
              headers: responseHeaders
            })
          )
        }
      )
      const onAbort = () => request.destroy(signal.reason ?? new Error('aborted'))
      signal?.addEventListener('abort', onAbort, { once: true })
      request.on('close', () => signal?.removeEventListener('abort', onAbort))
      request.on('error', reject)
      for (const [name, value] of headers) request.setHeader(name, value)
      if (init.body !== undefined && init.body !== null) request.write(init.body)
      request.end()
    })

  directFetch.destroy = () => agent.destroy()
  return directFetch
}
