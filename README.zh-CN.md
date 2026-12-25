# WireMagic（逸笔）

**落笔成真。**

WireMagic 是一个画线框图和各种图表的桌面应用。你的 agent（Claude Code、Cursor、Codex，或任何
支持 MCP 的客户端）在上面画出的是真实、可编辑的对象；画得不对的地方你直接上手改，改了什么，
agent 能准确读到。

![agent 在 WireMagic 里画 SQLite 的架构，一笔一笔回放](media/replay.gif)

## 两分钟试一下

1. **装应用。** 从 [wiremagic.ai](https://wiremagic.ai) 下载 macOS 或 Windows 版并打开。
2. **连上你的 agent。** 在开始面板点 **连接 Agent**（也在 **设置 → Agent Bridge（MCP）→ 连接客户端** 里），
   选好你的 agent，比如 Claude Code，再点 **开启并配置 Claude Code**（连接已经开着时是 **配置 Claude Code**），
   然后重启客户端。
3. **让它画。** 在一个你熟悉的代码仓库里，对 agent 说：

   > 用 WireMagic 把这个仓库的架构画出来。

   agent 会读代码、新建一页，把组件和它们之间的关系画出来。点工具栏的 **回放**，可以看这一页
   被一笔一笔画出来。

一键配置支持 Claude Code、Cursor 和 Codex。其他 MCP 客户端在同一个面板里选 **其他**，
连接关着的话先点 **开启本机连接**，再点 **复制连接配置**。

## 给 agent 装上画图技能

`draw-my-project` 技能教 agent 读懂一个仓库，画出每个框、每条箭头都有源码出处的架构图。以插件方式安装：

- **Claude Code**（2.1.275 及以上）：`/plugin install wiremagic --marketplace WireMagic-AI/WireMagic`
- **Codex**：`codex plugin marketplace add WireMagic-AI/WireMagic`，再 `codex plugin add wiremagic@wiremagic`
- **DeepSeek Harness**：用 [dsh-wiremagic](https://github.com/WireMagic-AI/dsh-wiremagic) 插件。

## agent 能做什么

- **用原生对象画图。** 93 种控件：界面线框、流程图形状、带角色的架构节点（服务、数据库、队列、
  人等），以及拖动节点时不会断开的连线。
- **按结构读画布。** 页面、控件、文字、谁连向谁，都是结构化数据，不用对着截图猜。
- **看到你改了什么。** 你手动改完，agent 可以只读取上次之后的变更，接着你的版本往下做。
- **自己检查。** 能校验布局、找出放不下的文字、导出预览图自己看一遍，再告诉你画完了。

一共 41 个工具，连上之后客户端里会列出来。

## 为什么是画布，而不是生成图片或 Mermaid

- **结果能改。** 每个框、每段文字、每条线都是对象，可以拖、可以换样式、可以删，不是一张死图。
- **双向。** agent 画，你改，agent 读到你的修改。Mermaid 代码块和图片都只有单向。
- **默认是手绘风格。** 画出来像草稿，正适合讨论方案；也可以切到规整风格。
- **一张画布画所有东西。** 界面、流程、架构可以放在同一页。

## 本地与隐私

- 应用在你的电脑上运行，文件留在你的硬盘里。
- agent 连接只监听 `127.0.0.1`，需要应用生成的令牌，并拒绝来自网页的请求。
- 你可以给 agent 设成 **只读** 或 **允许编辑**。
- 这条路径不调用 WireMagic 的任何模型，AI 成本就是你的 agent 本来的成本。

## 价格

应用免费使用，不限页数，连接 agent 在所有方案里都免费。免费版导出的图带 WireMagic 标识。
付费方案去掉标识，其中订阅方案包含 WireMagic 自带的内置 AI。详见
[价格页](https://wiremagic.ai/pricing/)。

## 手动连接

一键配置会替你写好配置。想自己来的话，打开 **设置 → Agent Bridge（MCP）→ 高级设置**，选好客户端，点
**复制连接配置**（Windows 上的 Claude Code 是 **复制 PowerShell 命令**）再粘贴，内容是下面的形式
（以 macOS 为例），安装路径、端口和令牌会替你填好：

Claude Code

```sh
claude mcp add --scope user wiremagic \
  --env 'ELECTRON_RUN_AS_NODE=1' \
  --env 'NODE_DEBUG=' \
  --env 'WIREMAGIC_MCP_URL=http://127.0.0.1:<port>/mcp' \
  --env 'WIREMAGIC_MCP_TOKEN=<token>' \
  -- '/Applications/WireMagic.app/Contents/MacOS/WireMagic' '/Applications/WireMagic.app/Contents/Resources/agent-bridge/wiremagic-mcp.mjs'
```

Cursor（`~/.cursor/mcp.json`）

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

Codex（`~/.codex/config.toml`）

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

不设 `default_tools_approval_mode` 的话，Codex 每画一步都会先问。新建、打开、保存项目文件的那三个工具始终会问。

令牌是密钥，只粘贴到你信任的客户端里。

## 目前的限制

agent 连接还在 Beta 阶段。

- 由 WireMagic 配置好的客户端，需要时会在后台打开应用。用 `npx` 包或直接填 HTTP 地址的话，WireMagic
  需要保持运行。
- 位置由 agent 自己决定，没有自动排版；图比较挤的时候可能要让它再整理一遍，或者你自己拖几下。
- 形状里的文字会自动换行，但形状不会随文字变大。
- 应用界面有英文、简体中文、繁体中文和西班牙文。

## 可以试试这些话

- `用 WireMagic 把这个仓库的架构画出来。`
- `把注册流程画成三个界面，再把它们连起来。`
- `我挪动了一些东西，读一下我的修改，再按代码把图更新一遍。`
- `画出 POST /orders 这个请求从客户端到数据库经过的路径。`

## 这个仓库里有什么

WireMagic 本身不开源。这个仓库是它对外的家：

- [`plugins/wiremagic`](plugins/wiremagic/skills/draw-my-project/SKILL.md)：一个技能，告诉你的 agent 怎么读一个代码库、
  在 WireMagic 里把架构画出来。
- [`docs/tools.md`](docs/tools.md)：应用提供给 agent 的 41 个工具（英文）。
- [`examples/`](examples/)：agent 照着真实代码库画的三张图（SQLite、Redis、Kubernetes），是能直接打开的
  WireMagic 文件，每条箭头都附了源码出处。
- [Issues](../../issues)：提问、报 bug、提需求。

## 链接

- 官网：[wiremagic.ai](https://wiremagic.ai)
- 问题和缺陷：在本仓库提 issue。

WireMagic 是独立产品，可以打开 Balsamiq 的 `.bmpr` 文件，与 Balsamiq 没有关联。
