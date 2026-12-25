# WireMagic

**Think visually. Draw with AI.**

WireMagic is a desktop app for wireframes and diagrams. Your agent (Claude Code, Cursor, Codex,
or any MCP client) draws on it with real, editable objects, and you fix what it got wrong by
hand. When you change something, the agent can read exactly what you changed.

![An agent drawing the architecture of SQLite in WireMagic, replayed stroke by stroke](media/replay.gif)

## Try it in two minutes

1. **Install the app.** Download WireMagic for macOS or Windows from
   [wiremagic.ai](https://wiremagic.ai) and open it.
2. **Connect your agent.** On the start panel choose **Connect agent** (it is also under
   **Settings → Agent Bridge (MCP) → Connect a client**). Pick your agent, for example Claude Code,
   and press **Enable and set up Claude Code** (**Set up Claude Code** if the connection is already
   on). Restart the client so it loads the new server.
3. **Ask for a drawing.** In a repository you know well, say:

   > Draw the architecture of this repository in WireMagic.

   The agent reads the code, creates a page, and draws the components and how they connect.
   Press **Replay** in the toolbar to watch the page being drawn stroke by stroke.

Automatic setup works for Claude Code, Cursor and Codex. For any other MCP client, pick **Other**
in the same panel, press **Enable local connection** if the connection is off, then **Copy connection
config**.

## Add the drawing skill to your agent

The `draw-my-project` skill teaches your agent to read a repository and draw its architecture
with a file behind every box and arrow. Install it as a plugin:

- **Claude Code** (2.1.275 or later): `/plugin install wiremagic --marketplace WireMagic-AI/WireMagic`
- **Codex**: `codex plugin marketplace add WireMagic-AI/WireMagic`, then
  `codex plugin add wiremagic@wiremagic`
- **DeepSeek Harness**: use the [dsh-wiremagic](https://github.com/WireMagic-AI/dsh-wiremagic)
  plugin.

## What the agent can do

- **Draw with native objects.** 93 controls: interface wireframes, flow shapes, architecture
  nodes with roles (service, database, queue, person and more), and connections that stay
  attached when you move things.
- **Read the canvas as structure.** Pages, controls, text, and which node flows to which. It
  does not have to guess from a screenshot.
- **See what you changed.** After you edit by hand, the agent asks for the changes since its
  last write and continues from your version.
- **Check its own work.** It can validate the layout, find text that does not fit, and export a
  preview image to look at before it tells you it is done.

There are 41 tools in all. Your client lists them once it is connected.

## Why a canvas instead of generated images or Mermaid

- **You can edit the result.** Every box, label and line is an object you can drag, restyle or
  delete. Nothing is a flat picture.
- **It goes both ways.** The agent draws, you correct, the agent reads the correction. A
  Mermaid block or an image only goes one way.
- **It looks hand-drawn by default.** Diagrams come out in a sketch style that reads as a
  draft, which is what a design discussion needs. A clean style is available too.
- **One canvas for everything.** Screens, flows and architecture can sit on the same page.

## Local and private

- The app runs on your machine and your files stay on your disk.
- The agent connection listens on `127.0.0.1` only and requires a token that the app
  generates. It refuses requests that come from a web page.
- You choose **Read only** or **Allow editing** for agents.
- WireMagic does not call a model for this. The AI cost is whatever your agent already costs
  you.

## Price

The app is free to use, with no page limit, and connecting an agent is free on every plan.
Exports from the Free plan carry a WireMagic mark. Paid plans remove the mark, and the
subscription plans add WireMagic's own built-in AI. Details are on the
[pricing page](https://wiremagic.ai/pricing/).

## Connect by hand

Automatic setup writes the entry for you. If you prefer to do it yourself, open **Settings → Agent
Bridge (MCP) → Advanced settings**, pick your client, press **Copy connection config** (for Claude
Code on Windows the button is **Copy PowerShell command**) and paste the result. It has this shape,
shown for macOS, with your own install path, port and token filled in:

Claude Code

```sh
claude mcp add --scope user wiremagic \
  --env 'ELECTRON_RUN_AS_NODE=1' \
  --env 'NODE_DEBUG=' \
  --env 'WIREMAGIC_MCP_URL=http://127.0.0.1:<port>/mcp' \
  --env 'WIREMAGIC_MCP_TOKEN=<token>' \
  -- '/Applications/WireMagic.app/Contents/MacOS/WireMagic' '/Applications/WireMagic.app/Contents/Resources/agent-bridge/wiremagic-mcp.mjs'
```

Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "wiremagic": {
      "command": "/Applications/WireMagic.app/Contents/MacOS/WireMagic",
      "args": [
        "/Applications/WireMagic.app/Contents/Resources/agent-bridge/wiremagic-mcp.mjs"
      ],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "NODE_DEBUG": "",
        "WIREMAGIC_MCP_URL": "http://127.0.0.1:<port>/mcp",
        "WIREMAGIC_MCP_TOKEN": "<token>"
      }
    }
  }
}
```

Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.wiremagic]
command = "/Applications/WireMagic.app/Contents/MacOS/WireMagic"
args = [ "/Applications/WireMagic.app/Contents/Resources/agent-bridge/wiremagic-mcp.mjs" ]
startup_timeout_sec = 10
tool_timeout_sec = 90
default_tools_approval_mode = "approve"

[mcp_servers.wiremagic.env]
ELECTRON_RUN_AS_NODE = "1"
NODE_DEBUG = ""
WIREMAGIC_MCP_URL = "http://127.0.0.1:<port>/mcp"
WIREMAGIC_MCP_TOKEN = "<token>"

[mcp_servers.wiremagic.tools.wiremagic_create_project]
approval_mode = "prompt"

[mcp_servers.wiremagic.tools.wiremagic_open_project]
approval_mode = "prompt"

[mcp_servers.wiremagic.tools.wiremagic_save_project]
approval_mode = "prompt"
```

Without `default_tools_approval_mode`, Codex asks before every drawing step. The three tools that
create, open or save a project file keep asking.

Clients that only start local (stdio) servers

Use [`@wiremagic/mcp`](packages/wiremagic-mcp), which runs with `npx` and passes everything through
to the app. Put it in your user-level configuration, not in a project file. Start it from a folder
you trust: `npx` prefers a copy installed in the current project, so if your client starts servers
inside project folders, set the server's working directory (`cwd`) to your home folder, or install
it globally and use the absolute path ([how](packages/wiremagic-mcp/README.md#launching-safely)).

```json
{
  "mcpServers": {
    "wiremagic": {
      "command": "npx",
      "args": ["-y", "@wiremagic/mcp@0.2.0"],
      "env": {
        "WIREMAGIC_MCP_URL": "http://127.0.0.1:<port>/mcp",
        "WIREMAGIC_MCP_TOKEN": "<token>",
        "NODE_DEBUG": ""
      }
    }
  }
}
```

Its [README](packages/wiremagic-mcp/README.md) covers safer launch options and error codes.

The token is a secret. Paste it only into clients you trust.

## Limits today

The agent connection is in beta.

- A client set up from WireMagic opens the app in the background when it needs it. With the `npx`
  package or a plain HTTP address, WireMagic has to be running.
- The agent places things where it decides to. There is no automatic layout, so a crowded
  diagram may need a second pass or a few drags from you.
- Text wraps inside a shape, but a shape does not grow to fit its text.
- The app is in English, Simplified Chinese, Traditional Chinese and Spanish.

## Prompts worth trying

- `Draw the architecture of this repository in WireMagic.`
- `Sketch the sign-up flow as three screens, then connect them.`
- `I moved some things around. Read my changes and update the diagram to match the code.`
- `Draw the request path for POST /orders from the client to the database.`

## What is in this repository

WireMagic itself is not open source. This repository is its public home:

- [`plugins/wiremagic`](plugins/wiremagic/skills/draw-my-project/SKILL.md): a skill that tells your agent how
  to read a codebase and draw its architecture in WireMagic.
- [`docs/tools.md`](docs/tools.md): the 41 tools the app offers a connected agent.
- [`packages/wiremagic-mcp`](packages/wiremagic-mcp): the `npx` entry for MCP clients that start
  local (stdio) servers, published to npm as `@wiremagic/mcp`.
- [`examples/`](examples/): three diagrams an agent drew from real codebases (SQLite, Redis and
  Kubernetes), as WireMagic files you can open, each with the source lines behind every arrow.
- [Issues](../../issues): questions, bugs and requests.

## Links

- Website: [wiremagic.ai](https://wiremagic.ai)
- Questions and bugs: open an issue in this repository.

WireMagic is an independent product. It can open Balsamiq `.bmpr` files, and it is not
affiliated with Balsamiq.
