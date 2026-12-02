# Graph and canvas libraries for an investigative link-analysis canvas (verified 2026-12-02)

## Verified versions
Versions and dates come from the npm registry (`registry.npmjs.org/<pkg>`). Repo activity comes from the GitHub API, both queried on 2026-12-02.

| Package | Latest (date) | License | Signal |
|---|---|---|---|
| `@xyflow/react` | **13.0.3** (2026-11-23); 13.0.0 shipped 2026-11-16 | MIT | 39.2k stars, last push 2026-12-02, 126 open issues+PRs |
| `elkjs` | **0.12.2** (2026-11-25) | EPL-2.0 OR GPL-3.0-or-later (GPL added in 0.12.0) | `0.13.0` on npm is **deprecated**, so pin `~0.12.2` |
| `@dagrejs/dagre` | 3.1.4 (2026-11-24) | MIT | Ships TS types and ESM, active |
| `d3-force` | 3.0.1 (2026-11-03, first release since 2021) | ISC | Stable |
| `graphology` / `graphology-layout-forceatlas2` | 0.26.0 (2025-01) / 0.10.1 (2022) | MIT | Stable, FA2 includes a worker supervisor |
| `sigma` | **4.0.6** (2026-11-10); 4.0.0 shipped 2026-10-08 | MIT | `@sigma/layout-fa2-gpu` 4.0.0, `@react-sigma/core` 6.0.0 (2026-10-14) |
| `cytoscape` | 3.35.0 (2026-11-10) | MIT | fcose 2.2.0 (2023), cola 2.5.1 (2022), `cytoscape-svg` is **GPLv3** |
| `webcola` | 3.4.0 (2019) | MIT | Frozen |
| `reagraph` | 4.32.0 (2026-06-25) | Apache-2.0 | 1.1k stars, slower cadence |
| `@antv/g6` | 5.1.1 (2026-05-08) | MIT | 343 open issues+PRs, React nodes via `g6-extension-react` 0.2.7 (still pre-1.0) |
| `@cosmos.gl/graph` | 3.6.1 (2026-11-26) | MIT | OpenJS incubating project since 2025-05-14. Do not confuse it with `@cosmograph/cosmos`, which is **CC-BY-NC-4.0** |
| `html-to-image` | 1.11.13 (2025-02) | MIT | React Flow pins **1.11.11**. Bug [#516](https://github.com/bubkoo/html-to-image/issues/516) is still open |

## React Flow 13 (for the editable canvas)
**What changed in v13** ([changelog](https://reactflow.dev/whats-new/2026-11-16), [migration guide](https://reactflow.dev/learn/troubleshooting/migrate-to-v13)):
- The store is split into smaller stores (`useNodesStore`, `useViewportStore` and others), and the library is compiled with the React Compiler.
- New hooks `useNode` and `useEdge`, plus `changeParent()`, which re-parents a node and keeps its screen position.
- Parent nodes no longer have to come before their children in the nodes array.
- `onNodesChange` now receives a `NodeChangeset` and you call `changes.applyTo(nodes)`. `applyNodeChanges` has been removed.
- `onConnectEnd` reports flow coordinates instead of screen coordinates.
- Numeric `fitView` padding is now pixels.
- Styles live in `@layer xyflow`, which plays well with Tailwind 4.
- React 18 is the minimum.

**Free MIT core:**
- Custom nodes with any JSX, so shadcn components work.
- Sub-flows via `parentId` and `extent:'parent'`.
- `NodeResizer`, `NodeToolbar` and `EdgeToolbar`.
- Custom edges, with HTML edge labels via `EdgeLabelRenderer`.
- `MiniMap`, `Controls`, `Background` and `Panel`.
- Snap grid, selection box and keyboard accessibility.

**Pro only** ([pro/examples](https://reactflow.dev/pro/examples), from €129 a month): these are reference *code examples*, not locked library features. The list is Helper Lines, Undo/Redo, Copy/Paste, Dynamic and Selection Grouping, Expand/Collapse, Auto and Dynamic Layout, Force Layout, Edge Routing (libavoid), Editable Edge, Server-Side Image Creation, Node Position Animation, Shapes, Collaborative and Freehand Draw. You can build all of them yourself on the MIT core.

**Performance:** the docs give no official node count ([performance guide](https://reactflow.dev/learn/advanced-use/performance)). My estimate (**UNVERIFIED**, based on the DOM architecture and community reports):
- **100 rich nodes:** trivial.
- **1,000:** workable with memoized nodes, `onlyRenderVisibleElements` (the docs warn it adds overhead) and level-of-detail rendering (a small chip below zoom 0.5).
- **10,000:** not viable.

Investigation canvases usually stay in the low hundreds, so this is a good fit.

**Export:** call `toPng` or `toSvg` from html-to-image on `.react-flow__viewport`, with `getNodesBounds` + `getViewportForBounds`, and pin `html-to-image@1.11.11` ([download-image example](https://reactflow.dev/examples/misc/download-image)). The SVG output wraps HTML in `foreignObject`, so it is not true vector output for PDF. Use PNG at pixelRatio 2 in reports. Behaviour inside macOS WKWebView under Tauri is **UNVERIFIED**; WebView2 on Windows is Chromium.

## Layout engines
| Engine | Use | Notes |
|---|---|---|
| **elkjs** `layered` | Directional chains (ownership, org, timeline) | Handles compound graphs with `elk.hierarchyHandling: INCLUDE_CHILDREN`, which maps to React Flow groups |
| elkjs `stress` | General link analysis | Can pin nodes with `org.eclipse.elk.stress.fixed` ([ref](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-stress.html)) |
| elkjs `radial` / `mrtree` / `force` | Ego network around a person, trees | |
| elkjs `disco` | Packing disconnected components | Re-enabled in 0.12.1 ([releases](https://github.com/kieler/elkjs/releases)) |
| elkjs (general) | All of the above | About 1.45 MB (figure from [React Flow layouting page](https://reactflow.dev/learn/layouting/layouting)) and transpiled from Java with GWT. Run it in a Worker: `elk-api.js` with `workerUrl` or `workerFactory`. Libavoid appears in the ELK reference but is **not** in the default elkjs algorithm set |
| dagre 3 | Fast layered layout, about 40 KB | Sub-flow layout breaks when nodes inside a group connect to nodes outside it |
| d3-force | Incremental, organic placement | Pin nodes with `fx` and `fy`, so new nodes appear near an anchor without reflowing the rest |
| graphology FA2 (worker), `@sigma/layout-fa2-gpu` | Explorer at 10k+ nodes | The GPU version runs inside sigma's WebGL context and writes positions back to graphology ([package](https://github.com/jacomyal/sigma.js/tree/main/packages/layout-fa2-gpu)) |
| fcose, cola | Cytoscape only | WebCola has been stale since 2019 |

## Library comparison
| Library | Rich React nodes | Editing | 100 / 1k / 10k nodes | Layout | Export | License |
|---|---|---|---|---|---|---|
| **React Flow 13** | Native JSX | Best (handles, resize, groups, toolbars) | yes / with care / no | Bring your own | PNG, foreignObject SVG | MIT |
| Cytoscape.js 3.35 | No (canvas; HTML only through overlays) | Moderate (compound nodes, edgehandles) | yes / yes / partial | Best built-in ecosystem | PNG/JPG built in; SVG only via a GPL plugin | MIT |
| **Sigma 4 + graphology** | No (WebGL primitives; v4 moves labels to WebGL with signed-distance fields) | Low, you build it | yes / yes / yes (10k-100k) | FA2 on CPU or GPU, noverlap | `@sigma/export-image` | MIT |
| reagraph 4.32 | Partial (three.js / R3F) | Drag, lasso | yes / yes / **UNVERIFIED** | Built in (force 2D/3D, hierarchical, radial, FA2) | **UNVERIFIED** | Apache-2.0 |
| G6 5.1 | Pre-1.0 React extension | Good (combos, plugins for history, snapline, minimap) | yes / yes / yes (WebGL, plus Rust/WASM/GPU layouts) | Many | **UNVERIFIED** in v5 | MIT |
| cosmos.gl 3.6 | No | None | Up to about 1M nodes | GPU force only | Canvas | MIT |

- **Cytoscape's WebGL renderer** has been a preview since 3.31 ([blog](https://blog.js.cytoscape.org/2025/01/13/webgl-preview/)), and WebGL bugs were still being fixed in November 2026.
- **G6's docs** are written in Chinese first.
- **Sigma 4 is a full rewrite**, so v3 tutorials do not apply.
- **Commercial options** (yFiles, KeyLines/ReGraph, Ogma, Neo4j NVL) are excluded on cost.
- **No 2025-2026 newcomer** comes close to the established libraries. Trap and galaxy-nodes are too immature to consider.

## Recommendation for this project
**1. Use `@xyflow/react@^13.0.3` for the investigation canvas.**
- **Node types:** `EntityNode` (shadcn Card with avatar, type icon and a status pill), `EvidenceNode` (thumbnail, SHA-256 hash), `NoteNode`, and `GroupNode` (a parent node with `NodeResizer`).
- **Edge type:** a single `RelationEdge`. Its label shows the relation type and confidence. Its stroke shows the status: fact solid, claim dashed, inference dotted, hypothesis amber dashed.
- **Level of detail:** read zoom from `useViewportStore` and switch to compact nodes below 0.5.
- **Skip Pro.** Undo/redo comes from the command bus in point 5. Helper lines are about 150 lines of code on `onNodeDrag`.

**2. Build a separate global knowledge-graph explorer with Sigma 4, graphology and `@react-sigma/core` 6.**
- Use FA2 in a worker, or the GPU FA2.
- Add Louvain communities and graphology metrics for centrality and paths.
- Add a "Send selection to canvas" action.
- Keep React Flow out of the explorer. Skip Cytoscape, since graphology covers the graph algorithms.

**3. Layout: elkjs 0.12.x in a Vite Worker, with `import url from 'elkjs/lib/elk-worker.min.js?url'` (this pattern is UNVERIFIED for 0.12).**
- Default to `stress`. Use `radial` for ego networks, `layered` for chains, and `disco` to pack components.
- Feed it `node.measured` sizes.
- Use d3-force for "place new nodes near X".
- Only lay out unpinned nodes or the current selection. Never reflow a canvas the user arranged by hand.
- EPL-2.0 is fine for a personal app, as long as you do not modify elkjs files.

**4. Store canvas state in SQLite. Canvas edges are views over domain relations, never free-floating lines.**
```sql
canvas(id, investigation_id, name, vp_x, vp_y, vp_zoom, version INTEGER, updated_at)
canvas_node(canvas_id, node_id, kind CHECK(kind IN('entity','evidence','note','group')),
  entity_id REFERENCES entity, evidence_id REFERENCES evidence, parent_node_id,
  x, y, w, h, z, pinned, collapsed, style_json, PRIMARY KEY(canvas_id,node_id))
canvas_edge(canvas_id, edge_id, relation_id NOT NULL REFERENCES relation ON DELETE CASCADE,
  source_node_id, target_node_id, hidden, style_json)
canvas_annotation(canvas_id, id, from_node, to_node, text)  -- purely visual arrows, typed separately
```
- **Drawing an edge** opens a "new relation" dialog. It creates a `relation` row with status=hypothesis, asserted by the analyst, with optional evidence IDs.
- **Deleting a canvas edge only hides it.** Retracting a relation is a separate, explicit action.
- **Edge labels and styles come from `relation`**, so a status change shows up on every canvas.
- **Offer "show N hidden relations"** when both endpoints are present on the canvas.
- **Positions are in flow coordinates.** Children are stored relative to their parent, matching React Flow.
- **When to write:** persist on `onNodeDragStop`, `onResizeEnd` and a debounced `onMoveEnd`. Each write is one Tauri command and one transaction.
- **Concurrency:** use `version` for optimistic concurrency between the UI and the agent.
- **No JSON blob as source of truth.** Keep `toObject()` snapshots only for frozen report figures.

**5. Let the AI agent drive the canvas through a typed command bus.**
```json
{"tool":"canvas.apply","canvas_id":"c1","rationale":"...","ops":[
 {"op":"add_entity","entity_id":"e42","near":"n7"},
 {"op":"connect","relation_id":"r9"},
 {"op":"propose_relation","from":"e42","to":"e7","type":"same_person_as","evidence_ids":["ev3"],"confidence":0.6},
 {"op":"group","node_ids":["n7","n8"],"label":"Shared avatar hash"},
 {"op":"layout","algo":"elk.stress","scope":"selection|unpinned"},
 {"op":"highlight","ids":["n7","r9"],"style":"focus","ttl_s":30}]}
```
- **Validate in Rust.** Use serde with a strict enum schema. Every ID must exist in this investigation, and the op count is capped.
- **View-only ops apply immediately with undo:** `layout`, `highlight`, `group`, `add_entity` (for an entity already in the knowledge base).
- **Ops that change the knowledge base need approval:** `propose_relation` shows ghost edges and nodes in a diff.
- **Agent and UI use the same command log**, so undo/redo and audit work the same for both.
- **Labels always render from DB fields as plain text.** Agent text appears only in an "AI note" badge, never as HTML. This blocks prompt injection through scraped content.

**6. Report figures are PNGs at 2x from html-to-image (pinned).** Each figure carries the relation IDs it shows, so citations resolve to evidence.