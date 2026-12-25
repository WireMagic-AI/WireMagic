# @wiremagic/mcp

Connect MCP clients that start local (stdio) servers to the [WireMagic](https://wiremagic.ai)
canvas running on your computer.

WireMagic's agent connection is a local MCP server inside the desktop app. Claude Code, Codex and
Cursor can be set up by the app itself (**Connect agent** on the start panel). This package is for
other clients: it runs as a small stdio server and passes everything through to the app.

From WireMagic 1.2.0 the app carries its own copy of this entry, and its automatic setup has
those clients run it on WireMagic itself, so an agent can open WireMagic when it is not running.
Started through `npx`, this package never opens the app: keep WireMagic open.

## Requirements

- WireMagic 1.1.0 or later, open, with the agent connection turned on.
- Node.js 20.11 or later.

## Set up

1. In WireMagic choose **Connect agent**, pick **Other**, press **Enable local connection** if the
   connection is off, then press **Copy connection config**.
2. Add the server to your client's **user-level** configuration. Do not put it in a project file
   that may be committed (such as `.mcp.json`, `.cursor/mcp.json` or `.vscode/mcp.json` inside a
   repository): the token in it lets local programs draw on your canvas. If your client starts
   servers inside project folders, read [Launching safely](#launching-safely) first.

   ```json
   {
     "mcpServers": {
       "wiremagic": {
         "command": "npx",
         "args": ["-y", "@wiremagic/mcp@0.3.0"],
         "env": {
           "WIREMAGIC_MCP_URL": "http://127.0.0.1:14712/mcp",
           "WIREMAGIC_MCP_TOKEN": "<the part after Bearer in the copied config>",
           "NODE_DEBUG": ""
         }
       }
     }
   }
   ```

   Instead of the two values you can put the whole copied text into `WIREMAGIC_MCP_CONFIG`. Use one
   form, not both. The port is the one in the copied config. Keep `"NODE_DEBUG": ""`: Node and npm
   debug logging could otherwise print the token while starting the server, and this package refuses
   to start when `NODE_DEBUG` is set.
3. Restart the client and ask it to draw something in WireMagic.

### Launching safely

`npx` prefers a package with the same name and version installed in the current project. If your
client starts servers inside a project folder, either set the server's working directory (`cwd`)
to your home folder, or install once and start the installed program by its absolute path:

```sh
npm install --global @wiremagic/mcp@0.3.0
which wiremagic-mcp        # on Windows: where wiremagic-mcp
```

Then use that path as `command`, with no `args`.

## What it does, and what it does not

- It talks only to `http://127.0.0.1:<port>/mcp`, the address WireMagic uses. Other forms
  (`localhost`, IPv6, other hosts) are refused. It follows no redirects and uses no proxy.
- It sends the token only to that address and stores nothing on disk.
- It does not read the clipboard, other apps' settings or WireMagic's own storage, and it collects
  no usage data.
- Tool results and errors from WireMagic reach your client unchanged. Problems of this package
  itself are reported with the fixed codes below, never with your data.
- If a request was sent but no reply arrived, it is not sent again: WireMagic may still finish it,
  so the agent is told to read the canvas before retrying.

## Trust

Like WireMagic's own automatic setup, this assumes that programs running as you on this
computer are trusted: the token sits in your client's configuration, and a program that took
WireMagic's port while the app was closed could receive it. The token works only on this
computer: WireMagic listens only on `127.0.0.1` and refuses requests from web pages. Turning the
connection off in WireMagic stops all access while it is off; turning it back on accepts the same
token again.

## Error codes

| Code | Meaning |
| --- | --- |
| `WM_NOT_CONFIGURED` | No WireMagic connection is configured for this client. |
| `WM_CONFIG_INVALID` | The configured values are not in an accepted form. |
| `WM_APP_NOT_RUNNING` | WireMagic is not open, or its agent connection is off. |
| `WM_APP_WAKE_TIMEOUT` | WireMagic was opened for the request but was not ready in time; nothing was sent. |
| `WM_TOKEN_REJECTED` | WireMagic did not accept the token; copy a fresh config. |
| `WM_FORBIDDEN` | WireMagic refused the request; it may be read only. |
| `WM_APP_BUSY` | WireMagic did not answer in time. |
| `WM_OUTCOME_UNKNOWN` | The request was sent but no reply arrived; read the canvas first. |
| `WM_TOOL_UNAVAILABLE` | The running WireMagic does not offer this tool. |
| `WM_UPSTREAM_ERROR` | Anything else that went wrong in the connection. |
| `WM_DEBUG_LOGGING_ON` | `NODE_DEBUG` is set; the server does not start with Node debug logging on. |

## License

MIT
