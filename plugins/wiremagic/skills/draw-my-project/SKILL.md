---
name: draw-my-project
description: Draw the architecture of the current repository on the WireMagic canvas, using what the code actually shows. Use when the user asks to draw, map or diagram this project, its architecture, or how its parts connect.
---

# Draw my project

The user wants to see their own project as an architecture diagram on the WireMagic canvas: the
main parts, and what talks to what. They will look at it, correct it by hand, and probably show
it to someone. A diagram that is small and right is worth far more to them than one that is
complete and partly invented, so the work is mostly deciding what to leave out and checking
that every box and line is backed by something in the repository.

WireMagic is a desktop app the user has open. You draw through its MCP tools (their names start
with `wiremagic_`). If those tools are not available, or `wiremagic_get_bridge_state` reports
that the app is not running or is read-only, stop and tell the user what to do: install WireMagic
from https://wiremagic.ai if they do not have it, open it, choose **Connect agent** on the start
panel (it is also under **Settings → Agent Bridge (MCP) → Connect a client**), pick this agent, press
the button that starts with **Enable and set up** (or **Set up** if the connection is already on),
and restart this client. If the canvas is view only, they press **Allow all configured clients to
edit** in the same panel, or choose **Allow editing** under **Settings → Agent Bridge (MCP)**.

## 1. Read the project before drawing anything

Find out what this system is made of. Useful places, in roughly this order: the README, the
package or build manifests, the top-level directories, entry points and server start-up code,
deployment and infrastructure files (compose files, Kubernetes manifests, Terraform, CI
workflows), environment variable examples, and database or queue client set-up.

You are looking for parts that run or store something: applications a person uses, services,
workers, databases, caches, queues, object storage, and outside systems the project calls.
Libraries, folders and modules inside one process are usually not architecture; leave them out
unless the project is a library and its modules are the point.

For each part and each connection, keep a note of the file that shows it. You will need those
notes at the end, and a part you cannot point to should not be drawn.

## 2. Decide what goes on the page

Aim for 6 to 12 nodes. If the project has more parts than that, draw the main path and group or
drop the rest; say what you dropped when you report back. A single-process project may only
have three or four nodes, and that is a fine diagram.

Give every node a role, because the role sets its shape, icon and colour: `person`, `client`,
`service`, `database`, `cache`, `queue`, `object_storage`, `external_system`.

Labels are what the user reads first. Use the names the project uses (the service's real name,
"Postgres", "Stripe"), one to three words. Connection labels say what crosses the line in one
or two words, such as "REST", "enqueues", "reads", "webhooks". Leave a connection unlabelled
rather than writing something vague like "uses".

## 3. Draw

Before your first write, call `wiremagic_get_control_grammar` with `detail: "summary"` and
`wiremagic_get_control_specs` for `roundButton` and `fieldSet` with `includeProps: true` and
`detail: "full"`. They describe the node and connection arguments; follow them rather than
guessing.

Create a new page named after the project, so nothing the user already has is touched.

Lay the nodes out left to right in the order a request travels: people and clients on the left,
the services they reach next, internal services and workers after that, data stores and queues
on the right. Put outside systems at the top or bottom edge near whatever calls them. Give each
node a size of about 160 by 88, and leave at least 90 between columns and 50 between rows so the
connection labels have room. Nothing lays the diagram out for you: the positions you choose are
the positions the user sees.

Create all the nodes in one `wiremagic_create_controls` call. Then read
`wiremagic_get_context_state` for the page's `canvasRevision` and create the connections with
`wiremagic_connect_controls_batch` (up to 50 in one call), passing that value as
`expectedRevision`. Choose the sides so lines leave a node toward the node they go to.

If one group of nodes clearly belongs together (everything inside a VPC, everything in one
deployable), you may put a single boundary around it. One is plenty.

## 4. Check it the way the user will see it

Call `wiremagic_review_canvas_changes` from the revision you started at and fix anything it
reports as a blocker or warning, such as text that does not fit or nodes that overlap. Then
call `wiremagic_export_preview` and look at the picture. Lines crossing through nodes, labels
sitting on top of each other, or a lopsided layout are worth one more pass of moving nodes;
after that pass, stop adjusting.

## 5. Tell the user what they are looking at

Keep the report short:

- what the diagram shows, in a sentence or two;
- for each node and connection, the file that backs it (a compact list is fine);
- what you left out and why;
- anything you were unsure about, said plainly, so they know where to look first.

Finish by telling them they can press **Replay** in the WireMagic toolbar to watch the page
being drawn, and that if they move or rename things on the canvas you can read their changes
and carry on from there.
