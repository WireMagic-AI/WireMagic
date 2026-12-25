# Agent Bridge tools

WireMagic 1.3.0 offers these 41 tools to a connected agent over MCP. Your client lists them, with their full descriptions and argument schemas, once it is connected. This page is generated from the app's tool catalog.

| Tool | What it does |
| --- | --- |
| `wiremagic_create_project` | Create a new WireMagic project in the running app. |
| `wiremagic_open_project` | Open a local absolute .wiremagic project file path in the running app. |
| `wiremagic_get_project_state` | Read bounded project, page, and control state from the running app. |
| `wiremagic_get_context_state` | Read the committed active page as local context v3, including explicit flows_to relations, labels, ports and bounded diagnostics. |
| `wiremagic_save_current_project` | Save the currently opened WireMagic project back to its existing .wiremagic file path. |
| `wiremagic_get_control_specs` | Use this after choosing control types from wiremagic_get_control_grammar, when you need default sizes, Agent-readable default state, or Agent authoring props for create_controls or modify_control. |
| `wiremagic_get_control_grammar` | Call this first before creating or redesigning WireMagic UI or diagrams. |
| `wiremagic_get_icon_catalog` | Search or browse the real WireMagic icon catalog before setting props.icon. |
| `wiremagic_get_canvas_changes_since` | Read the bounded active-page change journal since a canvas revision. |
| `wiremagic_review_canvas_changes` | Run the shared post-write WireMagic canvas quality gate. |
| `wiremagic_list_controls` | Read and page through active-page controls with optional filters. |
| `wiremagic_create_controls` | Atomically create a bounded parent-first layout graph. |
| `wiremagic_modify_control` | Modify one existing WireMagic control. |
| `wiremagic_move_controls` | Move, align, or distribute existing controls. |
| `wiremagic_arrange_controls` | Arrange existing controls into a stack and record advisory layout intent for future AI/handoff. |
| `wiremagic_delete_controls` | Delete one or more active-page controls. |
| `wiremagic_duplicate_controls` | Duplicate active-page controls with new ids. |
| `wiremagic_reparent_controls` | Set, auto-detect, detach, or mark explicit independent structural containment intent for active-page controls. |
| `wiremagic_create_comment` | Create a structured review comment attached to one or more existing non-comment controls. |
| `wiremagic_reply_comment` | Append a reply to an existing structured WireMagic comment thread without editing prior message history. |
| `wiremagic_set_comment_status` | Set an existing structured WireMagic comment thread to open or resolved. |
| `wiremagic_create_page` | Create a new page in the active project; it becomes this session's working page, so later page tools write it without a pageId. |
| `wiremagic_switch_page` | Show a page (and optionally one of its versions) on screen; this moves the person's view, so use it only when they want to see it. |
| `wiremagic_rename_page` | Rename a page in the active project. |
| `wiremagic_update_page_meta` | Rename a page and/or set its notes in one call. |
| `wiremagic_duplicate_page` | Duplicate a page in the active project without moving the person's view. |
| `wiremagic_create_page_version` | Save a copy of a page version as a new version of the same page, for example to keep the current design before changing it. |
| `wiremagic_list_blocks` | Read the project's Block library (reusable components): name, description, tags, size, control count, and whether an insert places a linked instance. |
| `wiremagic_insert_block` | Place an instance of a project Block onto the active page. |
| `wiremagic_create_block` | Save existing canvas controls into the project's Block library as a reusable component. |
| `wiremagic_select_controls` | Select existing controls in the running app without modifying the project. |
| `wiremagic_focus_controls` | Select and reveal existing controls in the running app viewport. |
| `wiremagic_get_rendered_bounds` | Read real Fabric rendered bounding boxes for active-page controls. |
| `wiremagic_inspect_canvas` | Read a bounded, read-only snapshot of the active WireMagic page. |
| `wiremagic_validate_canvas_layout` | Run deterministic read-only geometry QA on the active WireMagic page. |
| `wiremagic_save_project` | Save the active WireMagic project to a local absolute .wiremagic file path in an existing folder. |
| `wiremagic_export_preview` | Export an exact PNG preview from the running WireMagic renderer for visual QA. |
| `wiremagic_connect_controls` | Create exactly one typed flows_to or depends_on connection between two ordinary control IDs, optionally including ordinary group descendants. |
| `wiremagic_disconnect_controls` | Delete exactly one live supported page connection by its connectionId. |
| `wiremagic_connect_controls_batch` | Create up to 50 typed connections on one page in one undoable step: all are created or none. |
| `wiremagic_get_bridge_state` | Read main-process Agent Bridge state without a renderer round trip: enabled, running, accessMode, port, releaseChannel, app version, rendererAvailable, capabilities (pageAddressing, backgroundPageWrites, batchConnections, pageVersions, boundaryEndpoints), and lastError when present. |
